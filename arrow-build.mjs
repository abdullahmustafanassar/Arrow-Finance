import {verifyHostedJournal} from './pilot/hosted-journal-check.mjs';
import { cp, mkdir } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const defaultOpen = async config => (await import('@libsql/client/web')).createClient(config);

export async function verifyDatabase(env, open = defaultOpen, deadline = 5_000) {
  if (env.ARROW_VERIFY_DATABASE !== '1') return 'skipped';
  let url;
  try {
    const raw = env.TURSO_DATABASE_URL;
    if (typeof raw !== 'string' || !raw.startsWith('libsql://')) throw Error();
    url = new URL(raw);
    if (!url.hostname.endsWith('.turso.io') || url.username || url.password ||
        url.port || url.search || url.hash || (url.pathname && url.pathname !== '/')) throw Error();
    if (typeof env.TURSO_AUTH_TOKEN !== 'string' || !env.TURSO_AUTH_TOKEN.trim()) throw Error();
  } catch { throw Error('Database readiness check is not configured correctly.'); }
  const controller = new AbortController();
  let client;
  try {
    client = await open({url: url.href, authToken: env.TURSO_AUTH_TOKEN,
      fetch: (input, init) => fetch(input, {...init, redirect: 'error', signal: controller.signal})
    });
    const result = await Promise.race([
      client.execute('SELECT 1 AS ready'),
      sleep(deadline, undefined, {signal: controller.signal, ref: false}).then(() => { throw Error(); })
    ]);
    if (!Array.isArray(result.rows) || result.rows.length !== 1 || result.rows[0].ready !== 1) throw Error();
    return 'verified';
  } catch { throw Error('Database readiness check did not pass.'); }
  finally {
    controller.abort();
    try { client?.close(); } catch { /* do not log provider details */ }
  }
}

if (import.meta.main) {
  try {
    const status = await verifyDatabase(process.env);
    const journal = await verifyHostedJournal(process.env);
    if (journal === 'verified') console.log('Staging journal verified; isolated balanced EGP posting, access and duplicate checks passed; schema rolled back.');
    await mkdir(new URL('dist/', import.meta.url), {recursive:true});
    await cp(new URL('index.html', import.meta.url), new URL('dist/index.html', import.meta.url));
    console.log(status === 'verified' ? 'Database readiness verified.' : 'Database readiness check disabled.');
  } catch (error) {
    console.error(['Database readiness check is not configured correctly.','Database readiness check did not pass.','Finance staging journal check rejected its configuration.','Finance staging journal check did not pass.'].includes(error.message) ? error.message : 'Build failed.');
    process.exitCode = 1;
  }
}
