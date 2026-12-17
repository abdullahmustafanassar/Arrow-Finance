# Arrow Finance foundation

This Vercel project serves a static **In development** status. Select Framework Preset **Other**, keep the repo root, and deploy without any build or dependency installation. There are no public API endpoints or operational screens. Keep deployments on the free tier and do not connect the synthetic local purchase-to-pay demo to a public hostname.

The initial schema is in `migrations/0001_foundation.sql`. It contains no seed data and is not applied by Vercel. Use a dedicated Turso database for this project, separate from every other product and separately provisioned per preview and production. Apply the additive migration only to its intended empty pilot database using the authenticated Turso tooling; keep credentials out of Git and server-side only. Reserve `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` for the later authenticated server runtime. Nothing reads these values in the public foundation. A configured or migrated database does not mean the workflow is live.

The previous shared Arrow ERP + Finance synthetic purchase-to-pay fixture remains a separate localhost acceptance prototype. Production work still needs login, enforced organization isolation, transactional posting and audit, protected signed-in preview, and rollback. Do not enter real information in any local prototype or pilot until those checks pass.
