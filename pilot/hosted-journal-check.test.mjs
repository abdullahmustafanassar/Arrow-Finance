import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createClient} from '@libsql/client';
import {verifyHostedJournal} from './hosted-journal-check.mjs';

const env={VERCEL:'1',VERCEL_ENV:'preview',VERCEL_TARGET_ENV:'preview',VERCEL_GIT_COMMIT_REF:'ops/finance-staging-journal-check',FINANCE_ONEOFF_JOURNAL_TOKEN:'fixture-only'};
test('one-time runner is skipped on production, unrelated branches and absent credentials',async()=>{
  for(const overrides of [{VERCEL_ENV:'production'},{VERCEL_TARGET_ENV:'production'},{VERCEL:'0'},
    {VERCEL_GIT_COMMIT_REF:'synthetic-preview-libsql'},{FINANCE_ONEOFF_JOURNAL_TOKEN:''}]) {
    assert.equal(await verifyHostedJournal({...env,...overrides},()=>assert.fail('unexpected connection')),'skipped');
  }
  for(const overrides of [{TURSO_AUTH_TOKEN:'fixture-only'},{ARROW_PILOT_DATABASE_TOKEN:'fixture-only'},{FINANCE_ONEOFF_JOURNAL_TOKEN:' '}]) {
    await assert.rejects(verifyHostedJournal({...env,...overrides},()=>assert.fail('unexpected connection')),/rejected its configuration/);
  }
});
test('journal and schema exist only inside rollback, and both connections pin staging',async()=>{
  const folder=mkdtempSync(join(tmpdir(),'finance-check-'));
  let calls=0;
  const open=({url,authToken})=>{
    assert.equal(url,'https://arrow-finance-staging-celestial-gemini-tptxf5.aws-eu-central-1.turso.io');
    assert.equal(authToken,'fixture-only');
    calls++;
    return createClient({url:pathToFileURL(join(folder,'staging.sqlite')).href});
  };
  try {
    const testEnv={...env,TURSO_DATABASE_URL:'libsql://production.invalid',
      ARROW_PILOT_DATABASE_URL:'libsql://other.invalid'};
    assert.equal(await verifyHostedJournal(testEnv,open),'verified');
    assert.equal(calls,2);
    assert.equal(await verifyHostedJournal(testEnv,open),'verified');
    const existing=open({url:'https://arrow-finance-staging-celestial-gemini-tptxf5.aws-eu-central-1.turso.io',authToken:'fixture-only'});
    try {
      await existing.execute('CREATE TABLE pilot_postings (existing INTEGER)');
      await assert.rejects(verifyHostedJournal(testEnv,open),/did not pass/);
      const after=await existing.execute('PRAGMA table_info(pilot_postings)');
      assert.deepEqual(after.rows.map(row=>row.name),['existing']);
    } finally { existing.close(); }
  } finally {rmSync(folder,{recursive:true,force:true});}
});
