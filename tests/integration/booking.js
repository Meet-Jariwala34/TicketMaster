import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createApp } from '../../apps/api/src/app.js';
import { client } from './client.js';

const origin='https://tickets.example.test';
const seat=n=>'00000000-0000-4000-8000-0000000001'+n;
const headers=(key=randomUUID())=>({'Idempotency-Key':key});

async function newShow(db, days) {
  const {rows:[show]}=await db.query(`
    INSERT INTO performances(event_id,map_id,starts_at,ends_at,sales_open_at,sales_close_at,status,currency)
    SELECT event_id,map_id,now()+$1::interval,now()+$1::interval+interval '2 hours',
           now()-interval '1 hour',now()+$1::interval,'on_sale',currency
    FROM performances WHERE id='00000000-0000-4000-8000-000000000040' RETURNING id,map_id`,[days+' days']);
  const {rows:[tier]}=await db.query("INSERT INTO price_tiers(performance_id,name,price_minor) VALUES($1,'Main',25000) RETURNING id",[show.id]);
  await db.query(`INSERT INTO performance_seats(performance_id,map_id,seat_id,tier_id)
    SELECT $1,map_id,id,$3 FROM seats WHERE map_id=$2`,[show.id,show.map_id,tier.id]);
  return show.id;
}

export async function checkBooking(t,db,role,url) {
  const secret=randomBytes(32).toString('hex');
  const pools=[];
  async function api() {
    const pool=new pg.Pool({connectionString:url,options:'-c role='+role,max:8});
    pools.push(pool);
    const app=await createApp({pool,origin,secret,log:entry=>{
      if (entry.event==='error') console.error(entry.code);
    }});
    const server=app.listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(async()=>{server.close();await pool.end();});
    return server;
  }
  const servers=await Promise.all([api(),api()]);
  async function account(name,index) {
    const {send}=client(servers[index],origin);
    const login={email:name+'@example.test',password:'Only for testing 123!'};
    await send('GET','/csrf',200);
    const {id}=await send('POST','/users',201,{name,...login});
    await send('POST','/sessions',200,login);
    return {send,id};
  }
  const {send:a,id:buyer}=await account('seat-buyer',0);
  const {send:b}=await account('other-buyer',1);
  const {send:guest}=client(servers[0],origin);
  await t.test('local review fixture can be rerun without replacing inventory',async()=>{
    const sql=await readFile(new URL('../../db/postgres/seeds/booking.sql',import.meta.url),'utf8');
    await db.query(sql);
    await db.query(sql);
    const {items}=await guest('GET','/events/00000000-0000-4000-8000-000000000060/performances',200);
    assert.equal(items.length,2);
    assert.equal(items[0].priceVersion,1);
    const path='/performances/'+items[0].id+'/seats';
    assert.equal((await guest('GET',path,200)).items.length,60);
    const page=await guest('GET',path+'?limit=1',200);
    assert.equal(page.items[0].priceMinor,65000);
    assert.equal(page.priceVersion,items[0].priceVersion);
    assert.equal((await guest('GET',path+'?cursor='+page.nextCursor,200)).items.length,59);
    assert.deepEqual(await guest('GET',path+'?section=Other',200),{items:[],nextCursor:null,priceVersion:1});
  });
  const pid=await newShow(db,7), other=await newShow(db,8);
  const body=(nums,performanceId=pid)=>({performanceId,seatIds:nums.map(seat),expectedPriceVersion:1});
  const reserve=(send,nums,status=201,key=headers(),show=pid)=>send('POST','/holds',status,body(nums,show),key);
  const order=(send,id,status=201,key=headers())=>send('POST','/orders',status,{holdId:id},key);
  const release=(send,id)=>send('DELETE','/holds/'+id,200);
  const available=async n=>(await guest('GET','/performances/'+pid+'/seats',200)).items.find(s=>s.id===seat(n)).available;
  const expire=id=>db.query('UPDATE holds SET expires_at=clock_timestamp() WHERE id=$1',[id]);
  const sweep=()=>pools[0].query('SELECT ticketing.expire_booking_batch()');

  await t.test('requires CSRF, active buyer role, a key and real distinct seat IDs',async()=>{
    await guest('GET','/csrf',200);
    await reserve(guest,[12],401);
    await reserve(a,[12],403,{'X-CSRF-Token':''});
    await reserve(a,[12],400,{});
    await reserve(a,[12,12],400);
    await reserve(a,[12,13,14,15,16,17,18,19,20],400);
    await reserve(a,[12,99],400);
    await a('POST','/holds',400,{...body([12]),totalMinor:1},headers());
    await a('POST','/holds',400,{...body([12]),buyerId:buyer},headers());
    await db.query("DELETE FROM user_roles WHERE user_id=$1 AND role='buyer'",[buyer]);
    await reserve(a,[12],403);
    await db.query("INSERT INTO user_roles VALUES($1,'buyer')",[buyer]);
    for (const sql of ["UPDATE ticketing.holds SET status='released'","SELECT * FROM ticketing.request_keys",
      'SELECT ticketing.end_holds(NULL,true)']) await assert.rejects(pools[0].query(sql),{code:'42501'});
    assert.equal(await available(12),true);
  });
  await t.test('rejects stale prices, paused or closed sales and caps expiry at sale close',async()=>{
    const page=await guest('GET','/performances/'+pid+'/seats',200);
    assert.equal(page.priceVersion,1);
    const stale=await a('POST','/holds',409,{...body([12]),expectedPriceVersion:2},headers());
    assert.equal(stale.error,'PRICE_CHANGED');
    await db.query("UPDATE performances SET status='paused' WHERE id=$1",[pid]);
    assert.equal((await reserve(a,[12],409)).error,'SALES_CLOSED');
    await db.query("UPDATE performances SET status='on_sale',sales_close_at=now()-interval '5 seconds' WHERE id=$1",[pid]);
    await reserve(a,[12],409);
    const {rows:[{sales_close_at}]}=await db.query("UPDATE performances SET sales_close_at=now()+interval '1 minute' WHERE id=$1 RETURNING sales_close_at",[pid]);
    const short=await reserve(a,[12]);
    assert.equal(Date.parse(short.expiresAt),sales_close_at.getTime());
    await release(a,short.id);
    await db.query('UPDATE performances SET sales_close_at=starts_at WHERE id=$1',[pid]);
  });
  await t.test('one quote for concurrent retries, all-or-nothing conflicts and independent showtimes',async()=>{
    const key=headers();
    const [held,retry]=await Promise.all([reserve(a,[12,13],201,key),reserve(a,[13,12],201,key)]);
    assert.deepEqual(held,retry);
    assert.equal(held.totalMinor,50000);
    assert.equal(held.items.length,2);
    assert.equal(held.status,'active');
    assert.ok(Date.parse(held.expiresAt)-Date.parse(held.serverTime)<=300000);
    assert.equal((await reserve(a,[14],409,key)).error,'IDEMPOTENCY_CONFLICT');
    assert.equal(await available(12),false);
    assert.equal((await reserve(b,[14,13],409,key)).error,'SEAT_UNAVAILABLE');
    assert.equal(await available(14),true);
    const next=await reserve(b,[12],201,key,other);
    await b('GET','/holds/'+held.id,404);
    await b('DELETE','/holds/'+held.id,404);
    await order(b,held.id,404);
    assert.equal((await a('GET','/me/holds?performanceId='+pid,200)).items[0].id,held.id);
    assert.equal((await release(a,held.id)).status,'released');
    await release(a,held.id);
    assert.equal((await reserve(a,[12,13],201,key)).id,held.id);
    assert.equal(await available(12),true);
    await order(a,held.id,409);
    await release(b,next.id);
  });
  await t.test('one pending order per hold, immutable quote, private history and cancellation',async()=>{
    const held=await reserve(a,[12,13]);
    await db.query('UPDATE price_tiers SET price_minor=27000 WHERE performance_id=$1',[pid]);
    await a('POST','/orders',400,{holdId:held.id,totalMinor:1},headers());
    const key=headers();
    const [first,retry,another]=await Promise.all([order(a,held.id,201,key),order(a,held.id,201,key),order(a,held.id)]);
    assert.deepEqual(first,retry);
    assert.equal(first.id,another.id);
    assert.equal(first.status,'pending_payment');
    assert.equal(first.expiresAt,held.expiresAt);
    assert.equal(first.totalMinor,50000);
    assert.equal((await db.query('SELECT FROM order_items WHERE order_id=$1',[first.id])).rowCount,2);
    assert.equal((await db.query('SELECT FROM tickets WHERE order_id=$1',[first.id])).rowCount,0);
    await b('GET','/orders/'+first.id,404);
    assert.deepEqual((await b('GET','/me/orders',200)).items,[]);
    assert.equal((await a('GET','/me/orders',200)).items[0].id,first.id);
    assert.equal((await release(a,held.id)).orderStatus,'cancelled');
    assert.equal((await a('GET','/orders/'+first.id,200)).status,'cancelled');
    assert.equal(await available(12),true);
    await db.query('UPDATE price_tiers SET price_minor=25000 WHERE performance_id=$1',[pid]);
  });
  await t.test('expiry works without a worker and a delayed sweep preserves the replacement owner',async()=>{
    const old=await reserve(a,[12,13]);
    const pending=await order(a,old.id);
    await expire(old.id);
    assert.equal((await a('GET','/holds/'+old.id,200)).status,'expired');
    assert.equal((await a('GET','/orders/'+pending.id,200)).status,'expired');
    assert.equal((await order(a,old.id,409)).error,'HOLD_EXPIRED');
    assert.equal(await available(12),true);
    const replacement=await reserve(b,[12]);
    await Promise.all([sweep(),sweep()]);
    assert.equal((await db.query('SELECT status FROM orders WHERE id=$1',[pending.id])).rows[0].status,'expired');
    assert.equal(await available(12),false);
    assert.equal(await available(13),true);
    assert.equal((await release(a,old.id)).status,'expired');
    assert.equal((await b('GET','/holds/'+replacement.id,200)).status,'active');
    await release(b,replacement.id);
    const history=await a('GET','/me/orders?limit=1',200);
    assert.ok(history.nextCursor);
    assert.equal(history.items[0].id,pending.id);
    assert.equal((await a('GET','/me/orders?cursor='+history.nextCursor,200)).items.length,1);
  });
  await t.test('competing groups keep the losing seat free and live hold pages private',async()=>{
    const groups=await Promise.all([reserve(a,[12,13],[201,409]),reserve(b,[14,13],[201,409])]);
    const winner=groups.findIndex(r=>r.status==='active');
    assert.ok(winner>=0);
    assert.equal(groups[1-winner].error,'SEAT_UNAVAILABLE');
    const [owner,other]=winner===0 ? [a,b] : [b,a];
    const free=winner===0 ? 14 : 12;
    assert.equal(await available(free),true);
    const current=await reserve(owner,[free]);
    const path='/me/holds?performanceId='+pid+'&limit=1';
    assert.deepEqual((await other('GET',path,200)).items,[]);
    const first=await owner('GET',path,200);
    assert.equal(first.items[0].id,current.id);
    assert.deepEqual((await owner('GET',path+'&cursor='+first.nextCursor,200)).items.map(h=>h.id),[groups[winner].id]);
    await release(owner,current.id);
    await release(owner,groups[winner].id);
  });
  await t.test('parallel holds cannot bypass the per-buyer seat limit',async()=>{
    const results=await Promise.all([[12,13,14,15,16],[17,18,19,20,21]].map(ids=>reserve(b,ids,[201,409])));
    assert.equal(results.filter(r=>r.error==='SEAT_LIMIT').length,1);
    await release(b,results.find(r=>r.id).id);
  });
  await t.test('lock timeout is a retryable busy result and leaves the request key usable',async()=>{
    const key=headers();
    await db.query('BEGIN');
    try {
      await db.query('SELECT FROM performance_seats WHERE performance_id=$1 AND seat_id=$2 FOR UPDATE',[pid,seat(12)]);
      assert.equal((await reserve(b,[12],503,key)).error,'BOOKING_BUSY');
    } finally { await db.query('ROLLBACK'); }
    await release(b,(await reserve(b,[12],201,key)).id);
  });
  await t.test('100 distinct authenticated buyers compete for one seat through two API instances',async()=>{
    // Pre-create synthetic sessions so this exercise measures the hold endpoint,
    // without bypassing its real session, CSRF, role or inventory checks.
    const ids=Array.from({length:100},()=>randomUUID());
    const tokens=ids.map(()=>randomBytes(32).toString('hex'));
    await db.query("INSERT INTO users(id,display_name,email) SELECT id,'Fan',id::text||'@example.test' FROM unnest($1::uuid[]) id",[ids]);
    await db.query("INSERT INTO user_roles SELECT id,'buyer' FROM unnest($1::uuid[]) id",[ids]);
    await db.query(`INSERT INTO sessions(user_id,token_digest,access_until,expires_at)
      SELECT id,digest,now()+interval '15 minutes',now()+interval '1 day'
      FROM unnest($1::uuid[],$2::bytea[]) AS t(id,digest)`,[ids,tokens.map(s=>createHash('sha256').update(s).digest())]);
    const buyers=tokens.map((token,i)=>client(servers[i%2],origin,[['__Host-access',token]]).send);
    await Promise.all(buyers.map(send=>send('GET','/csrf',200)));
    const race=await Promise.all(buyers.map(async send=>{
      const key=headers();
      const result=await reserve(send,[12],[201,409,503],key);
      return result.error==='BOOKING_BUSY' ? reserve(send,[12],[201,409],key) : result;
    }));
    assert.equal(race.filter(r=>r.status==='active').length,1);
    assert.equal(race.filter(r=>r.error==='SEAT_UNAVAILABLE').length,99);
    const {rows}=await db.query("SELECT id FROM holds WHERE performance_id=$1 AND status='active'",[pid]);
    assert.deepEqual(rows,[{id:race.find(r=>r.id).id}]);
    assert.equal((await db.query("SELECT FROM outbox WHERE effect_key=$1",['held:'+rows[0].id])).rowCount,1);
  });
}
