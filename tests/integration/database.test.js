import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { migrate, seed, grantRuntime } from '../../db/postgres/cli.js';

const suffix = randomUUID().replaceAll('-', '');
const name = 'ticketing_test_' + suffix;
const role = 'test_api_' + suffix;
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const sam = id(1), jo = id(2), manager = id(3), show = id(40);
const digest = Buffer.alloc(32, 1);
const code = code => e => e.code === code;
let control, pool, owner, createdDB = false, createdRole = false;

before(async () => {
  if (!process.env.TEST_DATABASE_URL) throw Error('Set TEST_DATABASE_URL to a disposable local PostgreSQL cluster');
  const url = new URL(process.env.TEST_DATABASE_URL);
  assert.ok(!url.searchParams.has('database'), 'Set the database in the URL path');
  control = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 5000 });
  await control.connect();
  await control.query('CREATE DATABASE ' + name);
  createdDB = true;
  await control.query('CREATE ROLE ' + role + ' NOLOGIN');
  createdRole = true;
  url.pathname = '/' + name;
  pool = new pg.Pool({ connectionString: url.href, max: 16, connectionTimeoutMillis: 10000 });
  owner = await pool.connect();
  assert.equal((await owner.query('SELECT current_database() AS db')).rows[0].db,name);
  assert.equal((await migrate(owner)).length,20);
  await grantRuntime(owner,role);
  await owner.query('SET search_path=ticketing,pg_catalog');
  await seed(owner);
});

after(async () => {
  owner?.release();
  await pool?.end();
  try {
    if (createdDB) await control.query('DROP DATABASE ' + name);
    if (createdRole) await control.query('DROP ROLE ' + role);
  } finally {
    await control?.end();
  }
});

async function tx(fn, actor) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query("SET LOCAL lock_timeout='5s'");
    await db.query('SET LOCAL search_path=ticketing,pg_catalog');
    if (actor !== undefined) {
      await db.query('SET LOCAL ROLE ' + role);
      if (actor) await db.query("SELECT set_config('ticketing.actor_id',$1,true)",[actor]);
    }
    const value = await fn(db);
    await db.query('COMMIT');
    return value;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}

// Test fixture commands, not production booking endpoints. Use the same row ordering
// as the planned API and let the database guard reject a conflicting assignment.
async function reserve(buyer, numbers, performance = show, discount=0) {
  return tx(async db => {
    const keys = numbers.map(n => id(100 + n));
    const locked = await db.query(`SELECT seat_id FROM performance_seats
      WHERE performance_id=$1 AND seat_id=ANY($2::uuid[]) ORDER BY seat_id FOR UPDATE`,[performance,keys]);
    assert.equal(locked.rowCount, keys.length);
    const { rows:[{hold}] } = await db.query(`INSERT INTO holds
      (buyer_id,performance_id,currency,price_version,expires_at)
      VALUES ($1,$2,'INR',1,clock_timestamp()+interval '5 minutes') RETURNING id AS hold`,[buyer,performance]);
    await db.query(`INSERT INTO hold_items (hold_id,performance_id,seat_id,price_minor,discount_minor)
      SELECT $1,s.performance_id,s.seat_id,t.price_minor,$4 FROM performance_seats s
      JOIN price_tiers t ON (s.performance_id,s.tier_id)=(t.performance_id,t.id)
      WHERE s.performance_id=$2 AND s.seat_id=ANY($3::uuid[])`,[hold,performance,keys,discount]);
    const changed = await db.query(`UPDATE performance_seats SET hold_id=$1
      WHERE performance_id=$2 AND seat_id=ANY($3::uuid[])`,[hold,performance,keys]);
    assert.equal(changed.rowCount,keys.length);
    return hold;
  });
}
async function order(hold) {
  return tx(async db => {
    const { rows:[{id:orderId}] } = await db.query(`INSERT INTO orders
      (hold_id,buyer_id,performance_id,currency,total_minor)
      SELECT h.id,h.buyer_id,h.performance_id,h.currency,sum(i.line_total_minor)
      FROM holds h JOIN hold_items i ON h.id=i.hold_id WHERE h.id=$1 GROUP BY h.id RETURNING id`,[hold]);
    await db.query(`INSERT INTO order_items SELECT $1,hold_id,performance_id,seat_id
      FROM hold_items WHERE hold_id=$2`,[orderId,hold]);
    return orderId;
  });
}
async function capture(orderId) {
  await owner.query(`INSERT INTO payment_attempts
    (order_id,amount_minor,currency,provider,provider_key,provider_payment_id,status)
    SELECT id,total_minor,currency,'sandbox',$2,$3,'captured' FROM orders WHERE id=$1`,
    [orderId,randomUUID(),randomUUID()]);
}
async function confirm(hold, orderId, partial=false) {
  await tx(async db => {
    await db.query("UPDATE orders SET status='confirmed' WHERE id=$1",[orderId]);
    await db.query('UPDATE performance_seats SET hold_id=NULL, order_id=$1 WHERE hold_id=$2',[orderId,hold]);
    await db.query("UPDATE holds SET status='converted' WHERE id=$1",[hold]);
    await db.query(`INSERT INTO tickets (order_id,performance_id,seat_id,token_digest)
      SELECT order_id,performance_id,seat_id,sha256(uuid_send(gen_random_uuid()))
      FROM order_items WHERE order_id=$1 LIMIT $2`,[orderId,partial ? 1 : null]);
  });
}

test('migrations and sample data replay without duplicates', async () => {
  assert.deepEqual(await migrate(owner),[]);
  await seed(owner);
  assert.equal((await owner.query('SELECT * FROM performance_seats')).rowCount,20);
  await assert.rejects(grantRuntime(owner, 'public'),/Invalid/);
});
test('case-insensitive emails, time zones and seat map references',async () => {
  await assert.rejects(owner.query("INSERT INTO users(display_name,email) VALUES ('X','SAM@example.test')"),code('23505'));
  await assert.rejects(owner.query("UPDATE venues SET time_zone='Not/AZone'"),code('23514'));
  await assert.rejects(owner.query('INSERT INTO performance_seats (performance_id,seat_id,map_id,tier_id) VALUES ($1,$2,$3,$4)',
    [show,id(212),id(22),id(50)]),code('23503'));
});
test('a guest sees published details and prices without private identifiers', async () => {
  await tx(async db => {
    assert.equal((await db.query('SELECT * FROM events')).rowCount,1);
    assert.equal((await db.query('SELECT * FROM public_performances')).rowCount,2);
    const result=await db.query('SELECT * FROM public_inventory');
    assert.equal(result.rowCount,20);
    for (const field of ['buyer_id','order_id','hold_id']) assert.ok(!(field in result.rows[0]));
    assert.equal((await db.query('SELECT * FROM users')).rowCount,0);
  }, null);
  await assert.rejects(tx(db => db.query('SELECT * FROM credentials'),null),code('42501'));
  await assert.rejects(tx(db => db.query('UPDATE performance_seats SET hold_id=NULL'),null),code('42501'));
});
test('host editor can edit only a draft belonging to their organization',async () => {
  await tx(async db => {
    assert.equal((await db.query("UPDATE events SET title='Revised' WHERE id=$1",[id(31)])).rowCount,1);
    for (const n of [30,32]) assert.equal((await db.query("UPDATE events SET title='Invalid' WHERE id=$1",[id(n)])).rowCount,0);
  },manager);
  await assert.rejects(tx(db=>db.query("UPDATE events SET status='published'"),manager),code('42501'));
});
test('buyer isolation, forged favorite and pooled session cleanup',async () => {
  await tx(db=>db.query('INSERT INTO favorites(user_id,event_id) VALUES ($1,$2)',[sam,id(30)]),sam);
  await assert.rejects(tx(db=>db.query('INSERT INTO favorites(user_id,event_id) VALUES ($1,$2)',[jo,id(30)]),sam),code('42501'));
  for (const actor of [jo,null]) await tx(async db => {
    assert.equal((await db.query('SELECT * FROM favorites')).rowCount,0);
  },actor);
});
test('100 competing buyers on A12 produce one committed hold, A12 at another show is independent',async () => {
  const {rows}=await owner.query(`INSERT INTO users(display_name,email)
    SELECT 'Buyer '||i,'buyer'||i||'@example.test' FROM generate_series(1,100) i RETURNING id`);
  await owner.query("INSERT INTO user_roles SELECT id,'buyer' FROM users WHERE email LIKE 'buyer%@example.test'");
  const results=await Promise.allSettled(rows.map(b => reserve(b.id,[12])));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  for (const r of results) if (r.status==='rejected') assert.equal(r.reason.code,'23514',r.reason.message);
  assert.equal((await owner.query('SELECT * FROM holds')).rowCount,1);
  await reserve(jo,[12],id(41));
  assert.equal((await owner.query("SELECT * FROM performance_seats WHERE seat_id=$1 AND state='held'",[id(112)])).rowCount,2);
});
test('overlapping groups never leave the losing buyer a partial reservation',async () => {
  const results=await Promise.allSettled([reserve(sam,[14,13]),reserve(jo,[15,14])]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.code,'23514');
  const {rows}=await owner.query('SELECT hold_id FROM performance_seats WHERE performance_id=$1 AND seat_id=ANY($2::uuid[]) AND hold_id IS NOT NULL',
    [show,[id(113),id(114),id(115)]]);
  assert.equal(rows.length,2);
  assert.equal(rows[0].hold_id,rows[1].hold_id);
});
test('only the quoted buyer and currency can be used, quote is immutable',async () => {
  const hold=await reserve(sam,[16]);
  await assert.rejects(owner.query('UPDATE hold_items SET price_minor=1 WHERE hold_id=$1',[hold]),code('23514'));
  const sql='INSERT INTO orders(hold_id,buyer_id,performance_id,currency,total_minor) VALUES ($1,$2,$3,$4,$5)';
  await assert.rejects(owner.query(sql,[hold,jo,show,'INR',25000]),code('23503'));
  await assert.rejects(owner.query(sql,[hold,sam,show,'USD',25000]),code('23503'));
  await assert.rejects(owner.query(sql,[hold,sam,show,'INR',1]),code('23514'));
  const orderId=await order(hold);
  await assert.rejects(order(hold),code('23505'));
  await assert.rejects(owner.query(`INSERT INTO payment_attempts(order_id,amount_minor,currency,provider,provider_key)
    VALUES ($1,1,'INR','sandbox','wrong-amount')`,[orderId]),code('23503'));
  await assert.rejects(confirm(hold,orderId),code('23514'));
});
test('an expired hold can be reclaimed, stale cleanup and late capture cannot steal it',async () => {
  const old=await reserve(sam,[17]);
  const oldOrder=await order(old);
  await owner.query('UPDATE holds SET expires_at=clock_timestamp() WHERE id=$1',[old]);
  const fresh=await reserve(jo,[17]);
  const sweep=await owner.query('UPDATE performance_seats SET hold_id=NULL WHERE hold_id=$1',[old]);
  assert.equal(sweep.rowCount,0);
  await capture(oldOrder);
  await assert.rejects(confirm(old,oldOrder),code('23514'));
  const {rows:[seat]}=await owner.query('SELECT hold_id FROM performance_seats WHERE performance_id=$1 AND seat_id=$2',[show,id(117)]);
  assert.equal(seat.hold_id,fresh);
});
test('a paid group must issue every ticket atomically and cannot be sold twice',async () => {
  const hold=await reserve(sam,[18,19]);
  const orderId=await order(hold);
  await capture(orderId);
  await assert.rejects(capture(orderId),code('23505'));
  await assert.rejects(confirm(hold,orderId,true),code('23514'));
  assert.equal((await owner.query('SELECT * FROM performance_seats WHERE hold_id=$1',[hold])).rowCount,2);
  await confirm(hold,orderId);
  await assert.rejects(reserve(jo,[18]),code('23514'));
  await assert.rejects(owner.query(`INSERT INTO tickets(order_id,performance_id,seat_id,token_digest)
    VALUES ($1,$2,$3,$4)`,[orderId,show,id(118),digest]),code('23505'));
  for (const actor of [sam,jo,null]) await tx(async db=>{
    assert.equal((await db.query('SELECT id FROM orders WHERE id=$1',[orderId])).rowCount,actor===sam?1:0);
    assert.equal((await db.query('SELECT id FROM tickets WHERE order_id=$1',[orderId])).rowCount,actor===sam?2:0);
  },actor);
  await assert.rejects(tx(db=>db.query('SELECT token_digest FROM tickets'),sam),code('42501'));
});
test('request keys, inbox and job deduplication have separate scopes',async () => {
  const sql=`INSERT INTO request_keys(buyer_id,operation,request_key,payload_digest,expires_at)
    VALUES ($1,'hold','same-key',$2,now()+interval '1 day')`;
  await owner.query(sql,[sam,digest]);
  await assert.rejects(owner.query(sql,[sam,digest]),code('23505'));
  await owner.query(sql,[jo,digest]);
  const event=`INSERT INTO payment_inbox(provider,provider_event_id,provider_payment_id,event_kind,payload)
    VALUES ('sandbox','event-1','pay-1','paid','{}')`;
  await owner.query(event);
  await assert.rejects(owner.query(event),code('23505'));
  const job="INSERT INTO outbox(destination,effect_key,kind,payload) VALUES ($1,'order-1','issued','{}')";
  await owner.query(job,['email']);
  await assert.rejects(owner.query(job,['email']),code('23505'));
  await owner.query(job,['analytics']);
});
test('a consumed password reset cannot be consumed again',async () => {
  await owner.query(`INSERT INTO password_resets (token_digest,user_id,expires_at)
    VALUES ($1,$2,now()+interval '10 minutes')`,[digest,sam]);
  const sql=`UPDATE password_resets SET consumed_at=clock_timestamp()
    WHERE token_digest=$1 AND consumed_at IS NULL AND expires_at>clock_timestamp()`;
  assert.equal((await owner.query(sql,[digest])).rowCount,1);
  assert.equal((await owner.query(sql,[digest])).rowCount,0);
});
test('no guest or host-only hold, expired deadline extension, quote injection or payment regression', async () => {
  await assert.rejects(reserve(manager,[20]),code('23514'));
  const hold=await reserve(sam,[20]);
  await assert.rejects(owner.query("UPDATE holds SET expires_at=expires_at+interval '1 hour' WHERE id=$1",[hold]),code('23514'));
  await assert.rejects(owner.query('UPDATE holds SET buyer_id=$1 WHERE id=$2',[jo,hold]),code('23514'));
  const orderId=await order(hold);
  await assert.rejects(owner.query('INSERT INTO hold_items (hold_id,performance_id,seat_id,price_minor) VALUES ($1,$2,$3,25000)',
    [hold,show,id(121)]),code('23514'));
  await capture(orderId);
  await assert.rejects(owner.query("UPDATE payment_attempts SET status='failed' WHERE order_id=$1",[orderId]),code('23514'));
});
test('Phase 14 rounds each seat independently and rolls back incomplete allocations',async()=>{
  const hold=await reserve(jo,[18,19],id(41),10);
  const oid=await order(hold);
  await capture(oid);
  await assert.rejects(confirm(hold,oid,true),code('23514'));
  const allocation=()=>owner.query('SELECT commission_minor,host_minor FROM order_settlements WHERE order_id=$1',[oid]);
  assert.equal((await allocation()).rowCount,0);
  await confirm(hold,oid);
  // 29,990 × 5% = 1,499.5 per seat. Rounding the group would give 2,999.
  assert.deepEqual((await allocation()).rows,[{commission_minor:'3000',host_minor:'56980'}]);
});

test('every business table enforces RLS and hot-path indexes support their predicates',async () => {
  const {rows:[summary]} = await owner.query(`SELECT count(*)::int AS tables,
    bool_and(relrowsecurity AND relforcerowsecurity) AS protected
    FROM pg_class WHERE relnamespace='ticketing'::regnamespace AND relkind='r'
    AND relname<>'schema_migrations'`);
  assert.deepEqual(summary,{tables:36,protected:true});
  await tx(async db=>{
    // With tiny fixtures a sequential scan is normally cheaper. Check eligibility,
    // not production query latency or the cost-based planner's actual choice.
    await db.query('SET LOCAL enable_seqscan=off');
    for (const [query,bind,index] of [
      ['SELECT * FROM performance_seats WHERE performance_id=$1 AND seat_id=$2',[show,id(112)],'performance_seats_pkey'],
      ["SELECT * FROM holds WHERE status='active' AND expires_at < now() ORDER BY expires_at,id LIMIT 50",[],'expiring_holds'],
      ['SELECT * FROM orders WHERE buyer_id=$1 ORDER BY created_at DESC,id DESC LIMIT 20',[sam],'orders_buyer_page']
    ]) {
      const plan=await db.query('EXPLAIN (FORMAT JSON) '+query,bind);
      assert.ok(JSON.stringify(plan.rows).includes(index),index);
    }
  });
});
test('Express authentication with the restricted API role', async t=>{
  const {checkAuth}=await import('./auth.js');
  const url=new URL(process.env.TEST_DATABASE_URL);
  url.pathname='/'+name;
  await checkAuth(t,owner,role,url.href);
});

if (process.env.EXPORT_TEST_EXPLORER === '1') {
  test('export a visual snapshot of the isolated test fixtures', async () => {
    const { snapshot } = await import('../../db/postgres/explorer.js');
    await snapshot(owner);
  });
}

test('Host studio with the restricted API role', async t => {
  const {checkHosts} = await import('./hosts.js');
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.pathname = '/' + name;
  await checkHosts(t, owner, role, url.href);
});

test('Phase 5 public discovery and isolated search worker',async t=>{
  const {checkDiscovery}=await import('./discovery.js');
  const url=new URL(process.env.TEST_DATABASE_URL);
  url.pathname='/'+name;
  await checkDiscovery(t,owner,role,url.href);
});

test('Phase 6 reservations through two Express servers',async t=>{
  const {checkBooking}=await import('./booking.js');
  const url=new URL(process.env.TEST_DATABASE_URL);
  url.pathname='/'+name;
  await checkBooking(t,owner,role,url.href);
});

test('Phase 7 payments, webhooks and ticket issuance',async t=>{
  const {checkPayments}=await import('./payments.js');
  const url=new URL(process.env.TEST_DATABASE_URL);
  url.pathname='/'+name;
  await checkPayments(t,owner,role,url.href);
});

test('Phase 8 administration, session elevation and reporting',async t=>{
  const {checkAdmin}=await import('./admin.js');
  const url=new URL(process.env.TEST_DATABASE_URL);
  url.pathname='/'+name;
  await checkAdmin(t,owner,role,url.href);
});

test('Phase 8.5 host reporting and booking privacy',async t=>{
  const {checkStudio}=await import('./studio.js');
  const url=new URL(process.env.TEST_DATABASE_URL);
  url.pathname='/'+name;
  await checkStudio(t,owner,role,url.href);
});

test('Phase 9 monitoring, security and resilience',async t=>{
  const {checkMonitoring}=await import('./monitoring.js');
  const url=new URL(process.env.TEST_DATABASE_URL);
  url.pathname='/'+name;
  await checkMonitoring(t,owner,role,url.href);
});

test('Phase 10 load across two API instances, seat races and replay integrity',async t=>{
  const {checkScaling}=await import('./scaling.js');
  const url=new URL(process.env.TEST_DATABASE_URL);
  url.pathname='/'+name;
  await checkScaling(t,owner,role,url.href);
});

test('Phase 11 public read plans and publication checks',async()=>{
  const {readFile}=await import('node:fs/promises');
  await owner.query(await readFile(new URL('../../db/postgres/seeds/booking.sql',import.meta.url),'utf8'));
  const {profileReads}=await import('./performance.js');
  await profileReads(pool,role);
});

test('Phase 11 actor and booking lock timeout reset on commit and rollback',async()=>{
  const {verifyTransaction}=await import('./performance.js');
  await verifyTransaction(pool,sam);
});

test('Phase 12 customer accounts',async t=>{
  const {checkAccount}=await import('./account.js');
  const url=new URL(process.env.TEST_DATABASE_URL);
  url.pathname='/'+name;
  await checkAccount(t,owner,role,url.href);
});

test('migration replay stops if an applied checksum has changed',async () => {
  await owner.query("UPDATE schema_migrations SET checksum='changed' WHERE name='001_identity_and_hosts.sql'");
  await assert.rejects(migrate(owner),/Applied migration differs/);
});
