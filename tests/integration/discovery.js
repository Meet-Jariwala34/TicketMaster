import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import {localRedisUrl} from '../../infra/local/environment.js';
import pg from 'pg';
import {client} from './client.js';
import { createApp } from '../../apps/api/src/app.js';
import { searchWorker } from '../../apps/worker/src/jobs/search.js';
import { grantRuntime } from '../../db/postgres/cli.js';
import { elastic } from '@ticketing/discovery/adapters/elastic.js';
import { project } from '@ticketing/discovery/adapters/postgres.js';

export async function checkDiscovery(t,db,role,url) {
  const live = process.env.TEST_SEARCH_SERVICES==='1';
  const name = 'test_search_'+randomUUID().replaceAll('-','');
  const env = {ELASTICSEARCH_URL:'http://127.0.0.1:9200',REDIS_URL:localRedisUrl(live ? process.env.LOCAL_REDIS_PORT || '6379' : undefined),
    SEARCH_INDEX:name};
  await db.query('CREATE ROLE '+name+' NOLOGIN');
  const poolFor = role => new pg.Pool({connectionString:url,options:'-c role='+role,max:4});
  const web = poolFor(role), workerPool = poolFor(name);
  const cleanup = [];
  t.after(async()=>{
    for (const close of cleanup) await close();
    await Promise.all([web.end(),workerPool.end()]);
    await db.query('DROP OWNED BY '+name);
    await db.query('DROP ROLE '+name);
  });
  await grantRuntime(db,name,true);
  await workerPool.query('SELECT ticketing.search_heartbeat()');
  await assert.rejects(workerPool.query('SELECT ticketing.payment_heartbeat()'),{code:'42501'});
  const seed = await readFile(new URL('../../db/postgres/seeds/discovery.sql',import.meta.url),'utf8');
  await db.query(seed);
  await db.query(seed);
  const api = async (searchEnv,checkSession) => {
    const app = await createApp({pool:web,origin:'https://tickets.example.test',secret:'s'.repeat(48),
      log:event=>{ if(event.event==='error') console.error(event); },searchEnv});
    const server=app.listen(0,'127.0.0.1');
    await once(server,'listening');
    cleanup.push(()=>{server.close();app.locals.closeSearch();});
    if (checkSession) await checkSession(server);
    return async (params='',status=200) => {
      const result = await fetch('http://127.0.0.1:'+server.address().port+'/api/v1/events?'+params);
      const page = await result.json();
      assert.equal(result.status,status,params.slice(0,80)+' '+page.error);
      return page;
    };
  };
  const fallback = await api({});
  const host = '00000000-0000-4000-8000-000000000015';
  const base = 'hostId='+host;
  const {rows:[{id}]} = await db.query("SELECT id FROM events WHERE title='Afterglow' AND host_id=$1",[host]);
  const {rows:[{id:other}]} = await db.query("SELECT id FROM events WHERE title='Night Rally' AND host_id=$1",[host]);
  // Add a second performance in Pune after midnight local time on the following date.
  const {rows:[{map_id,starts_at}]} = await db.query('SELECT map_id,starts_at FROM performances WHERE event_id=$1',[other]);
  const at = new Date(starts_at.getTime()+5.5*3600000);
  const {rows:[show]} = await db.query(`INSERT INTO performances(event_id,map_id,starts_at,ends_at,
    sales_open_at,sales_close_at,currency,status) VALUES ($1,$2,$3,$3::timestamptz+interval '1 hour',
    now(),$3,'INR','on_sale') RETURNING id,(starts_at AT TIME ZONE 'Asia/Kolkata')::date::text AS day`,[id,map_id,at]);
  await db.query("INSERT INTO price_tiers(performance_id,name,price_minor) VALUES ($1,'Premium',100000)",[show.id]);
  async function verify(query,source) {
    const result = await query(base+'&sort=trending');
    assert.equal(result.source,source);
    assert.equal(result.items.length,6);
    assert.equal(result.items[0].title,'Afterglow');
    assert.equal(new Set(result.items.map(x=>x.id)).size,6);
    assert.equal(result.items[0].priceMinor,50000);
    assert.equal(result.items[0].trend,undefined);
    assert.equal((await query('q=miRa+se&city=surat&host=dayl&category=CONCERT')).items[0].id,id);
    assert.equal((await query('q=afterg&city=Surat&minPriceMinor=60000&maxPriceMinor=65000')).items.length,0);
    assert.equal((await query('q=afterg&city=Surat&minPriceMinor=75000')).items[0].priceMinor,75000);
    assert.equal((await query('q=afterg&currency=USD')).items.length,0);
    assert.equal((await query('q=afterg&city=pune&maxPriceMinor=75000')).items.length,0);
    const pune = await query('q=afterg&city=pune&date='+show.day);
    assert.equal(pune.items[0].performanceId,show.id);
    assert.equal(pune.items[0].priceMinor,100000);
    assert.notEqual(at.toISOString().slice(0,10),show.day);
    const first = await query(base+'&limit=2');
    const second = await query(base+'&limit=2&cursor='+first.nextCursor);
    const third = await query(base+'&limit=2&cursor='+second.nextCursor);
    assert.equal(third.nextCursor,null);
    assert.equal(new Set([...first.items,...second.items,...third.items].map(x=>x.id)).size,6);
    await query(base+'&limit=3&cursor='+first.nextCursor,400);
    await query(base+'&limit=2&cursor='+first.nextCursor+'ZZZ',400);
    assert.equal((await query('q=Central+Preview')).items.length,0);
  }
  await t.test('PostgreSQL supports validated filters, distinct events and keyset paging',async()=>{
    await verify(fallback,'postgres');
    for (const bad of ['limit=0','limit=51','sort=bad','date=2026-02-30','minPriceMinor=15&maxPriceMinor=1',
      'hostId=invalid','q=...','q=1&q=2','currency=X99','cursor=bad','unknown=1']) await fallback(bad,400);
  });
  await t.test('API and worker credentials cannot access each other’s privileges',async()=>{
    await assert.rejects(web.query('SELECT * FROM ticketing.claim_search_jobs(1)'),{code:'42501'});
    await assert.rejects(workerPool.query('SELECT * FROM ticketing.users'),{code:'42501'});
    await assert.rejects(workerPool.query("UPDATE ticketing.outbox SET completed_at=now()"),{code:'42501'});
    await assert.rejects(workerPool.query("SELECT ticketing.auth_lookup('test')"),{code:'42501'});
  });
  await t.test('leases exclude competing workers, expire, reject stale tokens and dead-letter failures',async()=>{
    const claim = () => workerPool.query('SELECT * FROM ticketing.claim_search_jobs(1)');
    const {rows:[job]} = await claim();
    const {rows:[concurrent]} = await claim();
    assert.notEqual(job.job,concurrent.job);
    await db.query("UPDATE outbox SET leased_until=now()-interval '1 minute',attempts=5 WHERE id=$1",[job.job]);
    const {rows:[replacement]} = await claim();
    assert.equal(replacement.job,job.job);
    const finish = async (j,ok) => (await workerPool.query(
      'SELECT ticketing.finish_search_jobs($1,$2,$3) AS n',[[j.job],[j.token],ok])).rows[0].n;
    assert.equal(await finish(job,true),0);
    assert.equal(await finish(replacement,false),1);
    assert.equal(await finish(concurrent,false),1);
    assert.equal((await db.query('SELECT FROM outbox WHERE id=$1 AND dead_at IS NOT NULL',[job.job])).rowCount,1);
    assert.equal((await db.query('SELECT FROM outbox WHERE id=$1 AND available_at>now()',[concurrent.job])).rowCount,1);
    await db.query('UPDATE outbox SET available_at=now(),dead_at=NULL,attempts=0 WHERE id=ANY($1)',[[job.job,concurrent.job]]);
  });
  await t.test('unreachable search service falls back without exposing private listings',async()=>{
    const down=await api({ELASTICSEARCH_URL:'http://127.0.0.1:1'});
    assert.equal((await down(base)).source,'postgres');
  });
  await t.test('favorites need a session and CSRF, deduplicate retries and stay private', async()=>{
    await api({},async server=>{
      const origin = 'https://tickets.example.test';
      const {send}=client(server,origin);
      const path='/me/favorites/'+id;
      await send('GET','/csrf',200);
      await send('PUT',path,401);
      const login={email:'musicfan@example.test',password:'Test-only-secret-123'};
      const user=await send('POST','/users',201,{...login,name:'Music Fan'});
      await send('POST','/sessions',200,login);
      await send('PUT',path,403,undefined,{'x-csrf-token':''});
      await send('PUT','/me/favorites/00000000-0000-4000-8000-000000000031',404);
      await send('PUT',path,200);
      const first=await send('GET','/me/favorites',200);
      assert.equal(first.items.length,1);
      assert.equal(first.items[0].id,id);
      await send('PUT',path,200);
      assert.deepEqual(await send('GET','/me/favorites',200),first);
      await client(server,origin).send('GET','/me/favorites',401);
      const count = async()=> (await db.query('SELECT FROM favorites WHERE user_id=$1',[user.id])).rowCount;
      assert.equal(await count(),1);
      await send('DELETE',path,200);
      await send('DELETE',path,200);
      assert.equal(await count(),0);
    });
  });
  if (!live) return;
  const worker=searchWorker(workerPool,env);
  cleanup.push(()=>worker.close());
  await worker.ensure();
  cleanup.push(async()=>{
    const removed=await fetch(env.ELASTICSEARCH_URL+'/'+name,{method:'DELETE'});
    assert.ok(removed.ok);
  });
  await worker.rebuild();
  while (await worker.drain()) {}
  const search=await api(env);
  await t.test('real Elasticsearch nested matching, venue-local dates and point-in-time pagination',async()=>{
    await verify(search,'elasticsearch');
    assert.ok((await db.query("SELECT FROM outbox WHERE destination='event_pages' AND completed_at IS NULL")).rowCount>=6);
  });
  await t.test('Redis outage bypasses the cache while Elasticsearch continues serving',async()=>{
    const uncached=await api({...env,REDIS_URL:'redis://127.0.0.1:1'});
    const result=await uncached('q=afterglow');
    assert.equal(result.source,'elasticsearch');
    assert.equal(result.cache,'bypass');
    assert.equal(result.items[0].id,id);
  });
  await t.test('new publication replaces a cached empty result once the worker drains the outbox',async()=>{
    const key='q=Daybreak';
    assert.equal((await search(key)).items.length,0);
    assert.equal((await search(key)).cache,'hit');
    const actor='00000000-0000-4000-8000-000000000003';
    await db.query('BEGIN');
    try {
      await db.query("SELECT set_config('ticketing.actor_id',$1,true)",[actor]);
      const {rows:[{draft}]}=await db.query('SELECT new_event($1,$2) AS draft',
        [host,{title:'Daybreak',category:'Concert'}]);
      const time=n=>new Date(Date.now()+n*3600000).toISOString();
      await db.query('SELECT schedule_performance($1,1,$2)',[draft.id,{
        mapId:map_id,startsAt:time(96),endsAt:time(98),salesOpenAt:time(-1),salesCloseAt:time(95),
        currency:'INR',tiers:[{section:'Main',priceMinor:65000},{section:'Balcony',priceMinor:95000}]
      }]);
      await db.query('SELECT publish_event($1,2)',[draft.id]);
      await db.query('COMMIT');
    } catch (error) { await db.query('ROLLBACK'); throw error; }
    assert.equal((await fallback(key)).items.length,1);
    const waiting=await search(key);
    assert.equal(waiting.source,'postgres');
    assert.equal(waiting.items[0].title,'Daybreak');
    assert.equal(await worker.drain(),1);
    const visible=await search(key);
    assert.equal(visible.cache,'miss');
    assert.equal(visible.items[0].title,'Daybreak');
    assert.equal(await worker.drain(),0);
  });
  await t.test('warm cache rechecks visibility, worker invalidates hits and stale writes lose',async()=>{
    const key='q=afterglow&host=daylight';
    const first=await search(key);
    assert.equal(first.cache,'miss');
    assert.equal((await search(key)).cache,'hit');
    const old=await project(workerPool,[{event_id:id,revision:1}]);
    await db.query("UPDATE hosts SET status='suspended' WHERE id=$1",[host]);
    assert.equal((await search(key)).items.length,0);
    await worker.drain();
    await elastic(env).write(old);
    const page=await search(key);
    assert.equal(page.cache,'miss');
    assert.equal(page.items.length,0);
    const record=await fetch(env.ELASTICSEARCH_URL+'/'+name+'/_doc/'+id);
    assert.equal((await record.json())._source.visible,false);
    await db.query("UPDATE hosts SET status='verified' WHERE id=$1",[host]);
    await worker.drain();
    assert.equal((await search(key)).items.length,1);
  });
}
