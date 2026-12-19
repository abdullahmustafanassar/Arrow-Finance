import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createClient} from '@libsql/client';
import {openPreviewPilot} from './staging-write.mjs';
import {identityLinkSchema} from "./identity-directory.mjs";
import {createJournalHandler} from "./session-journal.mjs";

const product='finance';
const host='arrow-finance-staging-celestial-gemini-tptxf5.aws-eu-central-1.turso.io';
const preview={VERCEL_ENV:'preview',ARROW_ENABLE_SYNTHETIC_PILOT:'1',ARROW_PILOT_DATABASE_URL:'libsql://'+host,ARROW_PILOT_DATABASE_HOST:host,ARROW_PILOT_DATABASE_TOKEN:'fixture-only'};
const op=(subject,organization='ORG-A')=>({subject,organization});
const finance=product==='finance';
const primary=finance?op('POSTER'):op('BUYER');
const make=(id,requestId)=>finance?
 {action:'post',id,requestId,value:100,sourceRef:'SRC-'+id,debit:'EXPENSE',credit:'PAYABLE'}:
 {action:'draft',id,requestId,value:100,vendorRef:'V-1'};

test('preview gate rejects production, disabled, foreign hosts and shared credentials before connecting',async()=>{
 const denied=[{...preview,VERCEL_ENV:'production'},{...preview,ARROW_ENABLE_SYNTHETIC_PILOT:'0'}];
 for(const env of denied) await assert.rejects(openPreviewPilot(env,()=>assert.fail()),{code:'PILOT_DISABLED'});
 for(const env of [{...preview,TURSO_AUTH_TOKEN:'fixture-only'},
  {...preview,TURSO_DATABASE_URL:'libsql://'+host},
  {...preview,ARROW_PILOT_DATABASE_HOST:'arrow-other-synthetic-local.turso.io'},
  {...preview,ARROW_PILOT_DATABASE_HOST:'canary.turso.io',ARROW_PILOT_DATABASE_URL:'libsql://canary.turso.io'},
  {...preview,ARROW_PILOT_DATABASE_URL:'libsql://'+host+'/unexpected'}])
  await assert.rejects(openPreviewPilot(env,()=>assert.fail()),{code:'PILOT_CONFIG_INVALID'});
});

test('SDK-backed preview adapter: marker, scoped transaction, reuse protections and two isolated stores',async()=>{
 const folder=mkdtempSync(join(tmpdir(),'arrow-preview-'));
 const resources=[];
 const resource=x=>{resources.push(x);return x;};
 try {
  const url=n=>pathToFileURL(join(folder,n+'.sqlite')).href;
  const fixture=resource(createClient({url:url('primary')}));
  const secondFixture=resource(createClient({url:url('other')}));
  for(const client of [fixture,secondFixture]) {
    for(const name of ['0001_foundation','0002_local_write_pilot']) {
      await client.executeMultiple(readFileSync(new URL('../migrations/'+name+'.sql',import.meta.url),'utf8'));
    }
    if(finance) await client.batch([
      "INSERT INTO pilot_memberships VALUES('ORG-A','POSTER','poster',1),('ORG-B','POSTER','poster',1)",
      "INSERT INTO pilot_accounts VALUES('ORG-A','EXPENSE',1),('ORG-A','PAYABLE',1)"
    ],'write');
    else await client.execute("INSERT INTO pilot_memberships VALUES('ORG-A','BUYER','buyer',1),('ORG-A','APPROVER','approver',1),('ORG-A','RECEIVER','receiver',1),('ORG-B','APPROVER','approver',1)");
  }
  const adapter=resource(await openPreviewPilot(preview,({url:declared,authToken})=>{
   assert.equal(declared,preview.ARROW_PILOT_DATABASE_URL); assert.equal(authToken,'fixture-only');
   return createClient({url:url('primary')});
  }));
  const second=resource(await openPreviewPilot(preview,()=>createClient({url:url('other')})));
  await assert.rejects(adapter.write(primary,make('D-1','R-1')),{code:'PILOT_MARKER_MISSING'});
  for(const client of [fixture,secondFixture]) {
    await client.execute('CREATE TABLE pilot_synthetic_store (product TEXT PRIMARY KEY, marker TEXT NOT NULL)');
    await client.execute({sql:'INSERT INTO pilot_synthetic_store VALUES (?,?)',args:[product,client===fixture?'synthetic-preview-only':'wrong-marker']});
  }
  await assert.rejects(second.write(primary,make('D-1','R-1')),{code:'PILOT_MARKER_MISSING'});
  await secondFixture.execute("UPDATE pilot_synthetic_store SET marker='synthetic-preview-only'");
  await assert.rejects(adapter.write(op('UNKNOWN'),make('D-1','R-1')),{code:'FORBIDDEN'});
  if(finance) await assert.rejects(adapter.write(op('POSTER','ORG-B'),make('D-1','R-1')),{code:'ACCOUNT_UNAVAILABLE'});
  const committed=await adapter.write(primary,make('D-1','R-1'));
  assert.equal(committed.id,'D-1');
  if(!finance) {
    const approve={action:'approve',id:'D-1',requestId:'R-A'};
    await assert.rejects(adapter.write(op('APPROVER','ORG-B'),approve),{code:'ORDER_NOT_FOUND'});
    await adapter.write(op('APPROVER'),approve);
    await assert.rejects(adapter.write(op('RECEIVER'),{action:'receive',id:'D-1',requestId:'R-B',value:90}),{code:'AMOUNT_MISMATCH'});
    assert.equal((await adapter.write(op('RECEIVER'),{action:'receive',id:'D-1',requestId:'R-B',value:100})).state,'received');
  } else assert.equal(committed.lines.reduce((sum,l)=>sum+l.debitMinor-l.creditMinor,0),0);
  await second.write(primary,make('D-1','R-1'));
  await assert.rejects(adapter.write(primary,make('D-2','R-1')),{code:'DUPLICATE_REQUEST'});
  const table=finance?'pilot_postings':'pilot_purchase_orders';
  assert.equal((await fixture.execute('SELECT count(*) AS n FROM '+table)).rows[0].n,1);
  assert.equal((await secondFixture.execute('SELECT count(*) AS n FROM '+table)).rows[0].n,1);

  const contender=resource(await openPreviewPilot(preview,()=>createClient({url:url('primary')})));
  const concurrent=await Promise.allSettled([adapter.write(primary,make('D-3','R-3')),contender.write(primary,make('D-3','R-3'))]);
  assert.equal(concurrent.filter(x=>x.status==='fulfilled').length,1);
  assert.equal((await fixture.execute('SELECT count(*) AS n FROM '+table)).rows[0].n,2);
  assert.equal((await fixture.execute("SELECT count(*) AS n FROM pilot_write_audit WHERE record_id='D-3'")).rows[0].n,1);
  await assert.rejects(adapter.write(primary,make('D-3','R-3')),{code:finance?'DUPLICATE_POSTING':'ORDER_EXISTS'});
 } finally {
  for(const item of resources.reverse()) item.close();
  rmSync(folder,{recursive:true,force:true});
 }
});

test('bound journal writes recheck the active identity link within the write transaction', async t => {
 const folder=mkdtempSync(join(tmpdir(),'arrow-identity-preview-'));
 const url=pathToFileURL(join(folder,'fixture.sqlite')).href;
 const fixture=createClient({url});
 const adapter=await openPreviewPilot(preview,()=>createClient({url}));
 t.after(()=>{adapter.close();fixture.close();rmSync(folder,{recursive:true,force:true});});
 await fixture.executeMultiple(readFileSync(new URL("../migrations/0001_foundation.sql",import.meta.url),"utf8"));
 await fixture.executeMultiple(readFileSync(new URL('../migrations/0002_local_write_pilot.sql',import.meta.url),'utf8'));
 await fixture.executeMultiple(identityLinkSchema);
 await fixture.executeMultiple(`
 CREATE TABLE pilot_synthetic_store (product TEXT PRIMARY KEY, marker TEXT NOT NULL);
 INSERT INTO pilot_synthetic_store VALUES ('finance','synthetic-preview-only');
 INSERT INTO pilot_memberships VALUES ('ORG-A','POSTER','poster',1),('ORG-B','POSTER','poster',1);
 INSERT INTO pilot_accounts VALUES ('ORG-A','EXPENSE',1),('ORG-A','PAYABLE',1);
 `);
 const issuer='https://finance-id.example.test', externalSubject='external-user';
 const link={issuer,externalSubject};
 const insert=organization=>fixture.execute({
  sql:'INSERT INTO pilot_identity_links VALUES (?,?,?,?)',args:[issuer,externalSubject,organization,'POSTER']});
 const remove=organization=>fixture.execute({
  sql:'DELETE FROM pilot_identity_links WHERE issuer=? AND external_subject=? AND organization_id=?',
  args:[issuer,externalSubject,organization]});
 const origin='https://finance.example.test';
 let beforeWrite=async()=>{};
 const handler=createJournalHandler({origin,resolveSession:async()=>({...primary,identityLink:link}),
   write:async (identity,cmd)=>{await beforeWrite();return adapter.writeBound(identity,cmd);}});
 const post=id=>{
  const {action,...body}=make(id,'R-'+id);
  return handler(new Request(origin+'/pilot/journal',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)}));
 };
 await assert.rejects(adapter.writeBound(primary,make('NO-LINK','R-NO-LINK')),{code:'FORBIDDEN'});
 await insert('ORG-A');
 beforeWrite=()=>remove('ORG-A');
 assert.equal((await post('REMOVED')).status,403);
 await insert('ORG-A');
 beforeWrite=()=>insert('ORG-B');
 assert.equal((await post('AMBIGUOUS')).status,403);
 await remove('ORG-B');
 beforeWrite=async()=>{};
 assert.equal((await post('AUTHORIZED')).status,201);
 const rows=await fixture.execute('SELECT posting_id FROM pilot_postings');
 const audit=await fixture.execute('SELECT record_id FROM pilot_write_audit');
 assert.deepEqual(rows.rows.map(r=>r.posting_id),['AUTHORIZED']);
 assert.deepEqual(audit.rows.map(r=>r.record_id),['AUTHORIZED']);
});
