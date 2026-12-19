import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAppSessionResolver} from './app-session.mjs';
import {createJournalHandler} from './session-journal.mjs';

const issuer='https://id.example.test/finance', audience='finance-preview', origin='https://finance.example.test';
const session={issuer,audience,subject:'external-1',expiresAtMs:2000,organization:'untrusted'};
const row={active:true,organization:'ORG-A',subject:'POSTER-A'};
const config={issuer,audience,verifyAppSession:()=>session,lookupActiveMembership:()=>[row],now:()=>1000};
const body={id:'P1',requestId:'R1',sourceRef:'S1',debit:'EXPENSE',credit:'PAYABLE',value:1250};
const request=()=>new Request(origin+'/pilot/journal',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
const setup=(overrides,write=()=>assert.fail('unexpected write'))=>createJournalHandler({origin,resolveSession:createAppSessionResolver({...config,...overrides}),write});

test('rejects unverified, cross-issuer, wrong-audience and expired sessions before membership lookup',async()=>{
  for (const invalid of [null,{...session,issuer:issuer+'/'},{...session,audience:'other-product'},{...session,expiresAtMs:1000}]) {
    const handler=setup({verifyAppSession:()=>invalid,lookupActiveMembership:()=>assert.fail('unexpected lookup')});
    assert.equal((await handler(request())).status,401);
  }
});

test('rejects missing, ambiguous or inactive membership',async()=>{
  for (const rows of [[],[row,{...row,organization:'ORG-B'}],[{...row,active:false}]]) {
    assert.equal((await setup({lookupActiveMembership:()=>rows})(request())).status,401);
  }
});

test('uses authoritative tenant mapping; rechecks provider on next journal request',async()=>{
  let verified=session;
  const handler=setup({verifyAppSession:()=>verified,lookupActiveMembership:key=>{
    assert.deepEqual(key,{issuer,subject:'external-1'});
    return [row];
  }},(identity,command)=>{
    assert.deepEqual(identity,{subject:'POSTER-A',organization:'ORG-A',identityLink:{issuer,externalSubject:'external-1'}});
    assert.deepEqual(command,{...body,action:'post'});
    return {id:'P1'};
  });
  assert.equal((await handler(request())).status,201);
  verified=null; // Simulate what the provider returns after revocation.
  assert.equal((await handler(request())).status,401);
});

test('fails closed if the authoritative directory is unavailable',async()=>{
  const r=await setup({lookupActiveMembership:()=>null})(request());
  assert.equal(r.status,503);
  assert.deepEqual(await r.json(),{error:'SESSION_UNAVAILABLE'});
});
