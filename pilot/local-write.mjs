import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

import {writeCommand, fail} from './write-workflow.mjs';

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

  let busy=false;
  async function write(identity,command) {
    if(busy) fail('PILOT_BUSY');
    busy=true;
    try {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result=await writeCommand({get,run},identity,command);
        db.exec('COMMIT');
        return result;
      } catch(error) { db.exec('ROLLBACK'); throw error; }
    } finally {busy=false;}
  }
  return {write,close:()=>db.close()};
}
