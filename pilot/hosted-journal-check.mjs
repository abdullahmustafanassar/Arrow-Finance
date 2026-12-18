import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {writeCommand} from './write-workflow.mjs';

const host='arrow-finance-staging-celestial-gemini-tptxf5.aws-eu-central-1.turso.io';
const branch='ops/finance-staging-journal-check';
const emptyQuery="SELECT count(*) AS n FROM sqlite_schema WHERE name IN ('pilot_postings','pilot_memberships','pilot_accounts','pilot_write_audit','pilot_audit_no_update','pilot_audit_no_delete')";
const openDefault=async config=>(await import('@libsql/client/web')).createClient(config);

export async function verifyHostedJournal(env,open=openDefault) {
  if (env.VERCEL !== '1' || env.VERCEL_ENV !== 'preview' || env.VERCEL_TARGET_ENV !== 'preview' ||
      env.VERCEL_GIT_COMMIT_REF !== branch) return 'skipped';
  const token=env.FINANCE_ONEOFF_JOURNAL_TOKEN;
  if (!token) return 'skipped';
  if (typeof token!=='string' || !token.trim() || token===env.TURSO_AUTH_TOKEN ||
      token===env.ARROW_PILOT_DATABASE_TOKEN) throw Error('Finance staging journal check rejected its configuration.');
  const deadline=AbortSignal.timeout(30_000);
  const config={url:'https://'+host,authToken:token,
    fetch:(input,init)=>fetch(input,{...init,redirect:'error',signal:AbortSignal.any([deadline,AbortSignal.timeout(5_000),...(init?.signal?[init.signal]:[])])})};
  let client,observer;
  try {
    client=await open(config);
    const tx=await client.transaction('write');
    try {
      const get=async(sql,...args)=>(await tx.execute({sql,args})).rows[0];
      const run=async(sql,...args)=>tx.execute({sql,args});
      assert.equal((await get(emptyQuery)).n,0);
      for (const name of ['0001_foundation','0002_local_write_pilot']) {
        await tx.executeMultiple(await readFile(new URL('../migrations/'+name+'.sql',import.meta.url),'utf8'));
      }
      await run("INSERT INTO pilot_memberships VALUES ('TEST-A','POSTER','poster',1),('TEST-A','VIEWER','viewer',1),('TEST-B','POSTER','poster',1)");
      await run("INSERT INTO pilot_accounts VALUES ('TEST-A','EXPENSE',1),('TEST-A','PAYABLE',1)");
      const command={action:'post',id:'ENTRY-1',requestId:'REQUEST-1',sourceRef:'SOURCE-1',debit:'EXPENSE',credit:'PAYABLE',value:1250};
      const write=(subject,organization,change={})=>writeCommand({get,run},{subject,organization},{...command,...change});
      await assert.rejects(write('VIEWER','TEST-A'),{code:'FORBIDDEN'});
      await assert.rejects(write('POSTER','TEST-B'),{code:'ACCOUNT_UNAVAILABLE'});
      const result=await write('POSTER','TEST-A');
      assert.deepEqual(result,{id:'ENTRY-1',currency:'EGP',lines:[
        {account:'EXPENSE',debitMinor:1250,creditMinor:0},
        {account:'PAYABLE',debitMinor:0,creditMinor:1250}]});
      await assert.rejects(write('POSTER','TEST-A',{id:'ENTRY-2',requestId:'REQUEST-2'}),{code:'DUPLICATE_POSTING'});
      assert.equal((await get("SELECT count(*) AS n FROM pilot_postings WHERE organization_id='TEST-A' AND amount_minor=1250 AND currency='EGP'")).n,1);
      assert.equal((await get("SELECT count(*) AS n FROM pilot_write_audit WHERE organization_id='TEST-A' AND actor='POSTER' AND action='post' AND record_id='ENTRY-1'")).n,1);
      assert.equal((await get('SELECT count(*) AS n FROM pilot_postings')).n,1);
      assert.equal((await get('SELECT count(*) AS n FROM pilot_write_audit')).n,1);
    } finally {
      try { await tx.rollback(); } finally { tx.close(); }
    }
    observer=await open(config);
    assert.equal((await observer.execute(emptyQuery)).rows[0].n,0);
    return 'verified';
  } catch {
    throw Error('Finance staging journal check did not pass.');
  } finally {
    observer?.close();
    client?.close();
  }
}
