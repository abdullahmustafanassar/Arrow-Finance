# Local synthetic write fixture

Run `node --test pilot/local-write.test.mjs` using Node 24. The suite creates and removes a temporary SQLite file. It uses fictional data only and has no networking, public route or production schema access. The Vercel build does not copy these files to its public output.

Finance: tenant-scoped poster enters one balanced debit/credit pair in integer EGP piasters for an active account pair. Unique source protects against duplicate posting. This is not a full chart, AP, AR, period close, or an accounting compliance claim.

Membership checks and action audit are within the same SQLite transaction. Actor and organization are trusted inputs for this server-library fixture, not user-submitted values. No hosted auth adapter is provided. Before a hosted pilot, implement signed-in identity binding, a remote transactional backend with tested concurrent writes, privacy and recovery controls, and a protected preview. Do not apply this migration in production or use real records.

## Staging adapter

The SDK-backed adapter is fail-closed and is not called by the public site or by a Vercel build. It requires an explicit Preview-only enable switch, a separate product-specific synthetic hostname, separate credentials, and a product-bound store marker checked in the same write transaction before any workflow statement. Missing markers or configurations fail closed. The caller must still bind subject/organization from verified claims rather than client JSON. No hosted handler, credentials, or database provisioning is included.

Use only the pinned disposable Preview host `arrow-finance-staging-celestial-gemini-tptxf5.aws-eu-central-1.turso.io`, with migration files applied to that isolated store and fictional memberships seeded deliberately. Explicitly create the guard in that database only, with the product value `finance` and marker `synthetic-preview-only`:

```sql
CREATE TABLE pilot_synthetic_store (product TEXT PRIMARY KEY, marker TEXT NOT NULL);
INSERT INTO pilot_synthetic_store VALUES ('finance', 'synthetic-preview-only');
```

Configure only the protected Vercel Preview environment with `ARROW_ENABLE_SYNTHETIC_PILOT=1`, `ARROW_PILOT_DATABASE_URL`, exact `ARROW_PILOT_DATABASE_HOST`, and a dedicated write-scoped `ARROW_PILOT_DATABASE_TOKEN`. Do not reuse the site's read-only production probe credentials. If commit acknowledgement is uncertain, query the record by its uniquely scoped reference before retrying. Do not stage writes until the protected test entry point, synthetic fixtures, credential separation and cleanup are approved, and never use these settings in production.

## Session-bound journal handler

`createJournalHandler` is an unmounted Web Request handler. It accepts bounded JSON with only journal fields, trusts only a server-resolved app session for organization and subject, and delegates the active role check, posting and audit to the existing transaction. Only the configured HTTPS origin can submit. Authentication and storage errors are not exposed to clients. This is not an identity provider, login screen, public route, or production release.

Next hosted gate: bind a real, invite-only application session on a dedicated protected Preview. Resolve an active company membership server-side from the verified provider's immutable issuer and subject, never from browser-supplied roles, organization IDs or email alone. Verify both permitted and denied roles in their actual browser sessions, including logout/revocation, that the hosted route starts disabled and that credentials cannot access production. Use fictional entries and confirm removal before enabling anything live.

Connect the app-session handler to the staging adapter's `writeBound` method, not the direct synthetic fixture writer. `writeBound` resolves the provider identity link inside the write transaction, requires exactly one matching active membership, and checks it against the previously resolved local subject and organization before posting or auditing. This rejects a link removed or made ambiguous between sign-in resolution and the posting transaction. The provider, identity directory and journal HTTP route remain unmounted.
