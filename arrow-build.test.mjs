import {strict as a} from 'node:assert';
import {test} from 'node:test';
import {verifyDatabase} from './arrow-build.mjs';
const env = {ARROW_VERIFY_DATABASE:'1',TURSO_DATABASE_URL:'libsql://fixture-example.turso.io',TURSO_AUTH_TOKEN:'synthetic-not-a-token'};
test('default-off never calls database client',async()=>a.equal(await verifyDatabase({},()=>a.fail()),'skipped'));
test('missing or non-Turso config never calls database client',async()=>{
 for(const bad of [{...env,TURSO_AUTH_TOKEN:''},{...env,TURSO_DATABASE_URL:'libsql://fixture.turso.io.example.com'},{...env,TURSO_DATABASE_URL:'libsql://test@fixture.turso.io'}])
   await a.rejects(verifyDatabase(bad,()=>a.fail()),{message:'Database readiness check is not configured correctly.'});
});
test('only SELECT 1, paired with a client close',async()=>{
 let closed=0;
 a.equal(await verifyDatabase(env,({url,authToken,fetch})=>{
   a.equal(url,env.TURSO_DATABASE_URL); a.equal(authToken,env.TURSO_AUTH_TOKEN); a.equal(typeof fetch,'function');
   return {execute:async q=>{a.equal(q,'SELECT 1 AS ready');return {rows:[{ready:1}]};},close:()=>closed++};
 }),'verified');
 a.equal(closed,1);
});
test('provider errors and unexpected rows are hidden and close client',async()=>{
 let closed=0;
 for (const execute of [async()=>{throw Error('private provider error: synthetic-not-a-token');},async()=>({rows:[{ready:0}]})])
  await a.rejects(verifyDatabase(env,()=>({execute,close:()=>closed++})),{message:'Database readiness check did not pass.'});
 a.equal(closed,2);
});
test('timeout is sanitized and closes client',async()=>{
 const hold=setTimeout(()=>{},100);
 let closed=0;
 try{await a.rejects(verifyDatabase(env,()=>({execute:()=>new Promise(()=>{}),close:()=>closed++}),1),{message:'Database readiness check did not pass.'});}
 finally{clearTimeout(hold);}
 a.equal(closed,1);
});
