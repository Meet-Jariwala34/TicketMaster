import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {seats} from '@ticketing/catalog';
import {checkPublication,listings} from '@ticketing/discovery/adapters/postgres.js';
import {booking} from '@ticketing/booking';

// Use only the disposable integration database. Run the actual application reads
// under the runtime role, with their original parameters and a read-only guard.
export async function profileReads(pool,role) {
  const client=await pool.connect();
  const plans={};
  function record(name) {
    return {async query(config,args) {
      assert.ok(!plans[name],'Expected one statement per public read');
      const {text,values}=typeof config==='string'?{text:config,values:args}:config;
      const result=await client.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) '+text,values);
      plans[name]=result.rows[0]['QUERY PLAN'][0];
      return client.query(text,values);
    }};
  }
  try {
    await client.query('BEGIN READ ONLY');
    await client.query('SET LOCAL ROLE '+role);
    const rows=await listings(record('search'),{q:['echo','harbor'],host:[],sort:'soonest',limit:12});
    const card=rows.find(item=>item.id==='00000000-0000-4000-8000-000000000060');
    assert.ok(card,'Expected the Echo Harbor booking fixture');
    const status=await checkPublication(record('visibility'),rows);
    assert.equal(status.visible,true);
    assert.equal((await checkPublication(client,[])).lag,status.lag);
    assert.equal((await checkPublication(client,[{...card,performanceId:card.id}])).visible,false);
    const map=await seats(record('seats'),card.performanceId,{limit:100});
    assert.equal(map.items.length,60);
  } finally {
    try { await client.query('ROLLBACK'); } finally { client.release(); }
  }
  await mkdir('test-results',{recursive:true});
  await writeFile('test-results/read-plans.json',JSON.stringify(plans,null,2)+'\n');
  console.table(Object.entries(plans).map(([query,plan])=>({
    query,planningMs:plan['Planning Time'],executionMs:plan['Execution Time'],
    hits:plan.Plan['Shared Hit Blocks'],reads:plan.Plan['Shared Read Blocks']
  })));
}

export async function verifyTransaction(pool,actor) {
  const client=await pool.connect();
  const settings=async db=>(await db.query(`SELECT current_setting('lock_timeout') AS timeout,
    nullif(current_setting('ticketing.actor_id',true),'') AS actor`)).rows[0];
  try {
    const before=await settings(client);
    // Pin both calls to this client to verify cleanup on physical connection reuse.
    const pinned={connect:async()=>({query:client.query.bind(client),release:()=>{}})};
    for (const abort of [false,true]) {
      const run=booking(pinned,actor,async db=>{
        assert.deepEqual(await settings(db),{timeout:'750ms',actor});
        if (abort) throw Error('intentional rollback');
      });
      if (abort) await assert.rejects(run,/intentional rollback/);
      else await run;
      assert.deepEqual(await settings(client),before);
    }
  } finally { client.release(); }
}
