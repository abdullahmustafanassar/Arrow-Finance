import { writeCommand, fail } from './write-workflow.mjs';
import { createIdentityDirectory } from './identity-directory.mjs';
const RELEASE_MARKER = 'synthetic-preview-only';
const requiredProduct = 'finance';

export async function openPreviewPilot(env, connect = async cfg => (await import('@libsql/client/web')).createClient(cfg)) {
  if (env?.VERCEL_ENV !== 'preview' || env.ARROW_ENABLE_SYNTHETIC_PILOT !== '1') fail('PILOT_DISABLED');
  const { ARROW_PILOT_DATABASE_URL: raw, ARROW_PILOT_DATABASE_HOST: host, ARROW_PILOT_DATABASE_TOKEN: token } = env;
  let u;
  try { if (!raw?.startsWith('libsql://')) throw Error(); u = new URL(raw); } catch { fail('PILOT_CONFIG_INVALID'); }
  const dedicatedHost = 'arrow-finance-staging-celestial-gemini-tptxf5.aws-eu-central-1.turso.io';
  if (host !== dedicatedHost || u.hostname !== dedicatedHost || u.username || u.password || u.port ||
    (u.pathname && u.pathname !== '/') || u.search || u.hash || !token?.trim() ||
    token === env.TURSO_AUTH_TOKEN) fail('PILOT_CONFIG_INVALID');
  if (env.TURSO_DATABASE_URL) {
    try { if (new URL(env.TURSO_DATABASE_URL).hostname === host) fail('PILOT_CONFIG_INVALID'); }
    catch { fail('PILOT_CONFIG_INVALID'); }
  }

  let client;
  try {
    client = await connect({
      url: u.href, authToken: token,
      fetch: (input, init) => fetch(input,{...init,redirect:'error',signal:AbortSignal.timeout(8_000)})
    });
  } catch { fail('PILOT_UNAVAILABLE'); }
  async function write(identity, command, requireLink = false) {
    let tx;
    try {
      tx = await client.transaction('write');
      const get = async (sql,...args) => (await tx.execute({sql,args})).rows[0];
      const run = async (sql,...args) => tx.execute({sql,args});
      let marker;
      try { marker = await get('SELECT marker FROM pilot_synthetic_store WHERE product=?',requiredProduct); }
      catch { fail('PILOT_MARKER_MISSING'); }
      if (marker?.marker !== RELEASE_MARKER) fail('PILOT_MARKER_MISSING');
      if (requireLink || identity?.identityLink) {
        const {issuer, externalSubject} = identity?.identityLink ?? {};
        if (typeof issuer !== 'string' || !issuer || typeof externalSubject !== 'string' || !externalSubject) fail('FORBIDDEN');
        const directory=createIdentityDirectory({execute:stmt=>tx.execute(stmt)});
        const rows=await directory({issuer,subject:externalSubject});
        if (rows.length!==1 || rows[0].organization!==identity.organization || rows[0].subject!==identity.subject) fail('FORBIDDEN');
      }
      const result = await writeCommand({get,run},identity,command);
      await tx.commit();
      return result;
    } catch (error) {
      try { if (tx && !tx.closed) await tx.rollback(); } catch { /* Rely on source-ref uniqueness if acknowledgement was lost. */ }
      if (error?.isPilotError) throw error;
      fail('PILOT_WRITE_UNCONFIRMED');
    } finally {
      try { tx?.close(); } catch { /* No provider details through caller. */ }
    }
  }
  // Wire only writeBound to the app session path. The direct writer is for existing synthetic fixtures.
  return {write,writeBound:(identity,command)=>write(identity,command,true),close:()=>client.close()};
}
