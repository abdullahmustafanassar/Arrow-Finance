import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLocalPilot } from './local-write.mjs';

test('authorized local writes, scoped rejection, rollback, and persistent audit',async t=>{
 const folder=mkdtempSync(join(tmpdir(),'arrow-durable-'));
 const file=join(folder,'pilot.sqlite');
 let app = openLocalPilot(file);
 const fixture = new DatabaseSync(file);
 t.after(()=>{app.close(); fixture.close(); rmSync(folder,{recursive:true,force:true});});
 const error=(f,code)=>assert.rejects(f,{code});
 const actor=(subject,organization='ORG-A')=>({subject,organization});

 const cmd=(id,requestId,sourceRef,value=100)=>({action:'post',id,requestId,sourceRef,value,debit:'EXPENSE',credit:'PAYABLE'});
 fixture.exec("INSERT INTO pilot_memberships VALUES('ORG-A','POSTER','poster',1),('ORG-A','VIEWER','viewer',1),('ORG-B','POSTER','poster',1),('ORG-A','INACTIVE','poster',0)");
 fixture.exec("INSERT INTO pilot_accounts VALUES('ORG-A','EXPENSE',1),('ORG-A','PAYABLE',1),('ORG-B','EXPENSE',1),('ORG-B','PAYABLE',0)");
 for(const who of ['VIEWER','INACTIVE']) await error(()=>app.write(actor(who),cmd('P-1','R-1','BILL-1')),'FORBIDDEN');
 await error(()=>app.write(actor('POSTER','ORG-B'),cmd('P-1','R-1','BILL-1')),'ACCOUNT_UNAVAILABLE');
 await error(()=>app.write(actor('POSTER'),cmd('P-1','R-1','BILL-1',1.5)),'INVALID_COMMAND');
 const first=await app.write(actor('POSTER'),cmd('P-1','R-1','BILL-1'));
 assert.equal(first.lines.reduce((total,line)=>total+line.debitMinor-line.creditMinor,0),0);
 await error(()=>app.write(actor('POSTER'),cmd('P-2','R-2','BILL-1')),'DUPLICATE_POSTING');
 await error(()=>app.write(actor('POSTER'),cmd('P-2','R-1','BILL-2')),'DUPLICATE_REQUEST');
 assert.equal(fixture.prepare('SELECT count(*) AS n FROM pilot_postings').get().n,1);
 await app.write(actor('POSTER'),cmd('P-2','R-2','BILL-2'));
 fixture.exec("UPDATE pilot_accounts SET active=1 WHERE organization_id='ORG-B'");
 await app.write(actor('POSTER','ORG-B'),cmd('P-1','R-1','BILL-1'));
 app.close(); app=openLocalPilot(file);
 assert.equal(fixture.prepare('SELECT sum(amount_minor) AS total FROM pilot_postings').get().total,300);

 assert.equal(fixture.prepare('SELECT count(*) AS n FROM pilot_write_audit').get().n,3);
 assert.throws(()=>fixture.exec('DELETE FROM pilot_write_audit'),/append-only/);
});
