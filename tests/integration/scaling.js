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
    const app=await createApp({pool,origin,secret,monitorEnv:{NODE_ENV:'test',LOAD_PROFILE:'1'},log:()=>{}});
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
  for (const row of result.rows) {
    const timings=row.p95Sample.timings;
    assert.ok(timings.app>=0);
    if (row.label==='Seat map') {
      assert.ok(timings['postgres.seats']>=0);
      assert.equal(timings['postgres.transaction'],undefined);
    } else if (row.label==='Event search') {
      assert.ok(timings['discovery.search']>=0);
    } else {
      for (const key of ['auth.session','postgres.transaction','postgres.acquire','postgres.work'])
        assert.ok(timings[key]>=0);
    }
  }
  assert.equal(result.replays,18);
  const {rowCount}=await owner.query(`SELECT FROM holds h JOIN users u ON u.id=h.buyer_id
    WHERE u.email LIKE 'load-%@example.test' AND h.status='active'`);
  assert.equal(rowCount,0);
}
