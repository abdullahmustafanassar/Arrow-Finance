# Arrow Finance staging journal verification

This is a one-off Vercel Preview build check, not a hosted application endpoint or a deployment to production. It only runs on `ops/finance-staging-journal-check` with Vercel's environment and target both set to Preview and a nonempty `FINANCE_ONEOFF_JOURNAL_TOKEN`. The destination is pinned to the dedicated Arrow Finance staging database over HTTPS; no production token, URL, application data, or new resources are required.

Before a hosted run, confirm the exact reviewed commit, protected Preview, and unused staging database. Use a short-lived read/write Turso token restricted to that one database, as a branch-scoped Preview-only secret. Run a fresh build with caching disabled. Never add the secret to Production, other branches, files or logs.

Success: “Staging journal verified; isolated balanced EGP posting, access and duplicate checks passed; schema rolled back.” The test creates both migrations only within the transaction, verifies a fictional journal and audit entry, rejects an unauthorized viewer, unconfigured organization and duplicate source, and always rolls back. It then checks for absence of its tables/triggers from another connection. If the success line is missing, do not assume the check ran. Independently inspect the staging database and remove the one-time Preview variable after either success or failure.

`npm test` uses disposable local libSQL databases; it does not contact Turso. The live Finance landing page is unaffected, and legitimate application sign-in and journal posting still need separate verification.
