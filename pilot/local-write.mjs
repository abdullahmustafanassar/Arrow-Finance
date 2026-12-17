import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const ref = v => typeof v === 'string' && /^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(v);
const amount = v => Number.isSafeInteger(v) && v >= 1 && v <= 100_000_000;
function fail(code) { throw Object.assign(new Error(code), {code}); }

export function openLocalPilot(filename) {
  if (!filename || !filename.endsWith('.sqlite')) throw new TypeError('Use a dedicated local .sqlite file.');
  const db = new DatabaseSync(filename,{enableForeignKeyConstraints:true,timeout:1000});
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const name of ['0001_foundation','0002_local_write_pilot']) {
      db.exec(readFileSync(new URL('../migrations/'+name+'.sql',import.meta.url),'utf8'));
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); db.close(); throw error; }
  const get = (s,...args) => db.prepare(s).get(...args);
  const run = (s,...args) => db.prepare(s).run(...args);
  function write(identity, command) {
    // The caller must supply a trusted server identity. No HTTP endpoint or login is provided.
    if (!identity || !ref(identity.subject) || !ref(identity.organization)) fail('FORBIDDEN');
    if (!command || !ref(command.requestId) || !ref(command.id)) fail('INVALID_COMMAND');
    const org = identity.organization, actor = identity.subject;
    db.exec('BEGIN IMMEDIATE');
    try {
      const role = get('SELECT role FROM pilot_memberships WHERE organization_id=? AND subject=? AND active=1',org,actor)?.role;
      const result = action({role,org,actor,get,run}, command);
      if (get('SELECT 1 FROM pilot_write_audit WHERE organization_id=? AND request_id=?',org,command.requestId)) fail('DUPLICATE_REQUEST');
      run('INSERT INTO pilot_write_audit(organization_id,request_id,actor,action,record_id) VALUES(?,?,?,?,?)',org,command.requestId,actor,command.action,command.id);
      db.exec('COMMIT');
      return result;
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  return { write, close: () => db.close() };
}

function action({role,org,get,run},command) {
  const {id,value,sourceRef,debit,credit} = command;
  if (command.action !== 'post') fail('INVALID_COMMAND');
  if (role !== 'poster') fail('FORBIDDEN');
  if (!ref(sourceRef) || !ref(debit) || !ref(credit) || debit === credit || !amount(value)) fail('INVALID_COMMAND');
  for (const account of [debit,credit]) {
    if (!get('SELECT 1 FROM pilot_accounts WHERE organization_id=? AND account_code=? AND active=1',org,account)) fail('ACCOUNT_UNAVAILABLE');
  }
  if (get('SELECT 1 FROM pilot_postings WHERE organization_id=? AND (posting_id=? OR source_ref=?)',org,id,sourceRef)) fail('DUPLICATE_POSTING');
  run("INSERT INTO pilot_postings (organization_id,posting_id,source_ref,debit_account,credit_account,currency,amount_minor) VALUES (?,?,?,?,?,'EGP',?)",org,id,sourceRef,debit,credit,value);
  return {id,currency:'EGP',lines:[{account:debit,debitMinor:value,creditMinor:0},{account:credit,debitMinor:0,creditMinor:value}]};
}
