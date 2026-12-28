import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import pg from 'pg';
import {createApp} from '../../apps/api/src/app.js';
import {exercise} from '../load/scenarios.js';

export async function checkScaling(t,owner,role,url) {
  await owner.query(await readFile(new URL('../../db/postgres/seeds/booking.sql',import.meta.url),'utf8'));
  const secret=randomUUID(), origin='http://127.0.0.1:8010';
  const targets=[];
  for(let i=0;i<2;i++) {
    const pool=new pg.Pool({connectionString:url,options:'-c role='+role,max:6});
    const app=await createApp({pool,origin,secret,log:()=>{}});
    const server=app.listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(async()=>{
      server.close();
      app.locals.closeSearch();
      await app.locals.operations.shutdown();
      await pool.end();
    });
    targets.push('http://127.0.0.1:'+server.address().port);
  }
  const result=await exercise({origin,targets});
  assert.equal(result.conflicts,25);
  assert.equal(result.replays,18);
  const {rowCount}=await owner.query(`SELECT FROM holds h JOIN users u ON u.id=h.buyer_id
    WHERE u.email LIKE 'load-%@example.test' AND h.status='active'`);
  assert.equal(rowCount,0);
}
