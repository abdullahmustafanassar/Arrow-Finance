import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openLocalPilot} from './local-write.mjs';
import {createJournalHandler} from './session-journal.mjs';

const origin = 'https://finance-preview.example.test';
const endpoint = origin + '/pilot/journal';
const command = {id:'P-1',requestId:'R-1',sourceRef:'BILL-1',debit:'EXPENSE',credit:'PAYABLE',value:1250};
function req({token='fixture-poster-A',body=command,host=endpoint,at=origin,type='application/json',method='POST'}={}) {
  return new Request(host,{method,headers:{Origin:at,'Content-Type':type,...(token?{Cookie:'pilot='+token}:{})},
    ...(method==='POST'?{body:typeof body==='string'?body:JSON.stringify(body)}:{})});
}
test('journal binds the session to the transaction and enforces tenant, role and replay boundaries',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'arrow-finance-session-'));
  const file=join(dir,'pilot.sqlite');
  const db=openLocalPilot(file), inspector=new DatabaseSync(file);
  t.after(()=>{inspector.close();db.close();rmSync(dir,{recursive:true,force:true});});
  inspector.exec("INSERT INTO pilot_memberships VALUES('ORG-A','POSTER','poster',1),('ORG-A','VIEWER','viewer',1),('ORG-B','POSTER','poster',1)");
  inspector.exec("INSERT INTO pilot_accounts VALUES('ORG-A','EXPENSE',1),('ORG-A','PAYABLE',1),('ORG-B','EXPENSE',1),('ORG-B','PAYABLE',0)");
  // Fixture simulates identities already verified by a trusted app session service.
  const sessions=new Map([
    ['pilot=fixture-poster-A',{subject:'POSTER',organization:'ORG-A'}],
    ['pilot=fixture-viewer-A',{subject:'VIEWER',organization:'ORG-A'}],
    ['pilot=fixture-poster-B',{subject:'POSTER',organization:'ORG-B'}]
  ]);
  const handler=createJournalHandler({origin,resolveSession:r=>sessions.get(r.headers.get('cookie')),write:db.write});
  for (const options of [{token:''},{token:'fixture-expired'}]) assert.equal((await handler(req(options))).status,401);
  assert.equal((await handler(req({token:'fixture-viewer-A'}))).status,403);
  assert.equal((await handler(req({token:'fixture-poster-B'}))).status,422);
  assert.equal((await handler(req({body:{...command,organization:'ORG-B',subject:'POSTER'}}))).status,400);
  assert.equal((await handler(req({body:{...command,value:12.5}}))).status,400);
  const result=await handler(req());
  assert.equal(result.status,201);
  assert.equal(result.headers.get('cache-control'),'no-store');
  assert.deepEqual(await result.json(),{id:'P-1',currency:'EGP',lines:[
    {account:'EXPENSE',debitMinor:1250,creditMinor:0},
    {account:'PAYABLE',debitMinor:0,creditMinor:1250}
  ]});
  assert.equal((await handler(req({body:{...command,id:'P-2'}}))).status,409);
  assert.equal((await handler(req({body:{...command,id:'P-2',sourceRef:'BILL-2'}}))).status,409);
  assert.equal(inspector.prepare('SELECT count(*) n FROM pilot_postings').get().n,1);
  assert.equal(inspector.prepare('SELECT count(*) n FROM pilot_write_audit').get().n,1);
  inspector.exec("UPDATE pilot_memberships SET active=0 WHERE organization_id='ORG-A' AND subject='POSTER'");
  assert.equal((await handler(req({body:{...command,id:'P-3',requestId:'R-3',sourceRef:'BILL-3'}}))).status,403);
  assert.equal(inspector.prepare('SELECT count(*) n FROM pilot_postings').get().n,1);
});
test('request policy rejects wrong origin, wrong host, verbs, content type, malformed or oversized bodies',async ()=>{
  const handler=createJournalHandler({origin,resolveSession:()=>({subject:'POSTER',organization:'ORG-A'}),write:()=>assert.fail('unexpected write')});
  assert.equal((await handler(req({at:'https://elsewhere.example.test'}))).status,403);
  assert.equal((await handler(req({at:'null'}))).status,403);
  assert.equal((await handler(req({host:'https://elsewhere.example.test/pilot/journal'}))).status,404);
  const get=await handler(req({method:'GET'}));
  assert.equal(get.status,405);
  assert.equal(get.headers.get('allow'),'POST');
  assert.equal((await handler(req({type:'text/plain'}))).status,415);
  assert.equal((await handler(req({body:'{invalid'}))).status,400);
  assert.equal((await handler(req({body:JSON.stringify({data:'x'.repeat(4500)})}))).status,413);
});
test('provider and database failures fail closed without exposing details',async ()=>{
  const handler=createJournalHandler({origin,resolveSession:()=>{throw Error('provider details');},write:()=>assert.fail('unexpected write')});
  const badAuth=await handler(req());
  assert.equal(badAuth.status,503);
  assert.deepEqual(await badAuth.json(),{error:'SESSION_UNAVAILABLE'});
  const handler2=createJournalHandler({origin,resolveSession:()=>({subject:'POSTER',organization:'ORG-A'}),write:()=>{throw Error('database details');}});
  const badWrite=await handler2(req());
  assert.equal(badWrite.status,503);
  assert.deepEqual(await badWrite.json(),{error:'POSTING_UNCONFIRMED'});
});
