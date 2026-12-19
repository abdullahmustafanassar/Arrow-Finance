// Unmounted application-session adapter for the protected Finance Preview.
const validId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:@|+-]{0,254}$/.test(value);

export function createAppSessionResolver({issuer, audience, verifyAppSession, lookupActiveMembership, now = Date.now}) {
  const parsed = new URL(issuer);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash ||
      !validId(audience) || typeof verifyAppSession !== 'function' ||
      typeof lookupActiveMembership !== 'function' || typeof now !== 'function') {
    throw new TypeError('Pinned HTTPS issuer and audience, provider verifier and membership lookup are required.');
  }
  return async request => {
    // The integration must verify the cookie with the app session provider and check revocation.
    // Vercel Deployment Protection or a decoded token alone is not a provider verifier.
    const session = await verifyAppSession(request);
    if (!session || session.issuer !== issuer || session.audience !== audience ||
        !validId(session.subject) || !Number.isSafeInteger(session.expiresAtMs) ||
        session.expiresAtMs <= now()) return null;

    // Only the server-side directory chooses the tenant and local subject. Ambiguous
    // memberships require a separately verified tenant selection and fail closed here.
    const memberships = await lookupActiveMembership({issuer, subject:session.subject});
    if (!Array.isArray(memberships)) throw new TypeError('Membership lookup unavailable.');
    if (memberships.length !== 1) return null;
    const row = memberships[0];
    if (row?.active !== true || !validId(row.organization) || !validId(row.subject)) return null;
    return {organization:row.organization, subject:row.subject, identityLink:{issuer, externalSubject:session.subject}};
  };
}
