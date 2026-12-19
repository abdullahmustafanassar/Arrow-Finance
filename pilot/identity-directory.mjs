export const identityLinkSchema = `-- Isolated Finance Preview only. Apply after 0002_local_write_pilot.sql.
CREATE TABLE IF NOT EXISTS pilot_identity_links (
  issuer TEXT NOT NULL COLLATE BINARY,
  external_subject TEXT NOT NULL COLLATE BINARY,
  organization_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  PRIMARY KEY (issuer, external_subject, organization_id),
  FOREIGN KEY (organization_id, subject) REFERENCES pilot_memberships(organization_id, subject)
) WITHOUT ROWID;
`;

// Keep unmounted until the Preview provider is verified and the journal transaction
// rechecks this same link, so concurrent identity revocation cannot authorize a write.
export function createIdentityDirectory({execute}) {
  if (typeof execute !== 'function') throw new TypeError('Directory query executor is required.');
  return async ({issuer, subject}) => {
    const result = await execute({
      sql: `SELECT m.organization_id AS organization, m.subject
        FROM pilot_identity_links i
        JOIN pilot_memberships m ON m.organization_id = i.organization_id AND m.subject = i.subject
        WHERE i.issuer = ? AND i.external_subject = ? AND m.active = 1
        ORDER BY i.organization_id LIMIT 2`,
      args: [issuer, subject]
    });
    if (!Array.isArray(result?.rows)) throw new TypeError('Directory unavailable.');
    return result.rows.map(row => ({active:true, organization:row.organization, subject:row.subject}));
  };
}
