const MAX_BYTES = 4096;
const fields = ['id', 'requestId', 'sourceRef', 'debit', 'credit', 'value'];

function reply(status, data, extra = {}) {
  return Response.json(data, {
    status, headers: {'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', ...extra}
  });
}

async function boundedJson(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('INVALID_JSON');
  const decoder = new TextDecoder('utf-8', {fatal:true});
  let size = 0, body = '';
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) return JSON.parse(body + decoder.decode());
      size += value.byteLength;
      if (size > MAX_BYTES) throw new Error('TOO_LARGE');
      body += decoder.decode(value, {stream:true});
    }
  } catch (error) {
    try { await reader.cancel(); } catch {}
    throw error;
  } finally {
    reader.releaseLock();
  }
}

// Library only, not mounted by Vercel. A deployment must supply a trusted app
// session resolver; Vercel Preview authentication alone is not app identity.
export function createJournalHandler({origin, resolveSession, write}) {
  const expected = new URL(origin);
  if (expected.protocol !== 'https:' || expected.origin !== origin ||
      typeof resolveSession !== 'function' || typeof write !== 'function') {
    throw new TypeError('A canonical HTTPS origin, session resolver and write service are required.');
  }
  return async req => {
    if (new URL(req.url).origin !== origin) return reply(404, {error:'NOT_FOUND'});
    if (req.method !== 'POST') return reply(405, {error:'METHOD_NOT_ALLOWED'}, {Allow:'POST'});
    if (req.headers.get('origin') !== origin) return reply(403, {error:'INVALID_ORIGIN'});
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return reply(415, {error:'UNSUPPORTED_CONTENT_TYPE'});
    }
    let session;
    try { session = await resolveSession(req); }
    catch { return reply(503, {error:'SESSION_UNAVAILABLE'}); }
    if (!session || !session.subject || !session.organization) return reply(401, {error:'SIGN_IN_REQUIRED'});

    let input;
    try { input = await boundedJson(req); }
    catch (error) {
      return error.message === 'TOO_LARGE' ?
        reply(413, {error:'BODY_TOO_LARGE'}) : reply(400, {error:'INVALID_JSON'});
    }
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).length !== fields.length || fields.some(k=>!Object.hasOwn(input,k))) {
      return reply(400, {error:'INVALID_COMMAND'});
    }
    const cmd = Object.fromEntries(fields.map(k=>[k,input[k]]));
    try {
      const identity = {subject:session.subject, organization:session.organization};
      if (session.identityLink) identity.identityLink=session.identityLink;
      const result = await write(identity, {...cmd,action:'post'});
      return reply(201, result);
    } catch (error) {
      const status = error?.isPilotError ?
        ({FORBIDDEN:403, INVALID_COMMAND:400, ACCOUNT_UNAVAILABLE:422, DUPLICATE_POSTING:409, DUPLICATE_REQUEST:409})[error.code] : null;
      return status ? reply(status,{error:error.code}) : reply(503,{error:'POSTING_UNCONFIRMED'});
    }
  };
}
