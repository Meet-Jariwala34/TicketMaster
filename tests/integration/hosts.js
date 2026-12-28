import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { createApp } from '../../apps/api/src/app.js';
import { client } from './client.js';

export async function checkHosts(t, db, role, url) {
  const pool = new pg.Pool({connectionString: url, options: '-c role='+role, max: 3});
  const origin = 'https://tickets.example.test';
  let token;
  const app = await createApp({ pool, origin, deliver:async (to,code)=>{token=code;}, secret: randomBytes(32).toString('hex'),
    log: entry => { if (entry.event === 'error') console.error(entry); } });
  const server = app.listen(0, '127.0.0.1');
  await once(server,'listening');
  t.after(async () => { server.close(); await pool.end(); });
  async function register(name) {
    const {send} = client(server, origin);
    const login = {email:name+'@example.test', password:'Only for a test 123!'};
    await send('GET','/csrf',200);
    const {id} = await send('POST','/users',201,{name,...login});
    await send('POST','/sessions',200,login);
    return {send,id};
  }
  const {send: owner, id: ownerId} = await register('organizer');
  const {send: staff, id: staffId} = await register('staff');
  const {send: reviewer, id: reviewerId} = await register('reviewer');
  const {send: guest} = client(server, origin);
  const host = {name:'Live India',kind:'organization'};
  const draft = {title:'Show',category:'concert',metadata:{performers:['Example Band']}};
  const hall = {name:'Hall 1',rows:[
    {section:'Main',label:'A',count:4,accessible:[1]},
    {section:'Balcony',label:'A',count:2}
  ]};
  const venue = {name:'Live House',city:'Surat',address:'1 Stage Road',countryCode:'IN',timeZone:'Asia/Kolkata',hall};
  const {id} = await owner('POST','/hosts',201,host);
  const org = '/hosts/'+id;
  const events = org+'/events';
  const member = org+'/members/'+staffId;
  const verify = '/admin'+org+'/verify';
  const review = {reason:'Ownership documents checked'};
  let plan, eventId, event, show;

  await t.test('requires a session and CSRF, rejects injected roles and unauthorized verification', async () => {
    await guest('GET','/csrf',200);
    await guest('POST','/hosts',401,host);
    await owner('POST','/hosts',403,host,{'x-csrf-token':''});
    await owner('POST','/hosts',400,{...host,status:'verified'});
    assert.equal((await owner('GET','/me/hosts',200)).items[0].role,'owner');
    await owner('PATCH',org,200,{bio:'Shows in Gujarat'});
    assert.equal((await owner('GET',org,200)).status,'pending');
    await staff('GET',org+'/venues',404);
    await staff('POST',events,404,draft);
    await owner('POST',verify,403,review);
    await db.query("INSERT INTO user_roles VALUES ($1,'admin'), ($2,'admin')",[ownerId,reviewerId]);
    await owner('POST','/admin/challenge',202,{});
    await owner('POST','/admin/challenge/verify',200,{code:token});
    assert.equal((await owner('POST',verify,403,review)).error,'FORBIDDEN');
    await db.query("DELETE FROM user_roles WHERE user_id=$1 AND role='admin'",[ownerId]);
    await assert.rejects(pool.query("SELECT ticketing.approve_host($1,NULL,'bypass')",[id]),{code:'42501'});
  });

  await t.test('owners delegate by organization, editors can create drafts, viewers cannot', async () => {
    await owner('PUT',org+'/members/'+ownerId,403,{role:'viewer'});
    await owner('PUT',member,400,{role:'owner'});
    await owner('PUT',member,200,{role:'viewer'});
    await staff('GET',org,200);
    await staff('GET',org+'/members',403);
    await staff('POST',events,403,draft);
    await owner('PUT',member,200,{role:'editor'});
    await staff('PATCH',org,403,{bio:'Unauthorized'});
    const first = await owner('GET',org+'/members?limit=1',200);
    const second = await owner('GET',org+'/members?limit=1&cursor='+first.nextCursor,200);
    assert.notEqual(first.items[0].userId, second.items[0].userId);
    assert.equal(second.nextCursor,null);
    await staff('GET',events+'?limit=1000',400);
    ({id:eventId} = await staff('POST',events,201,draft));
    event = '/events/'+eventId;
    await staff('POST',event+'/publish',403,{expectedVersion:1});
    await guest('GET',event,404);
    await owner('GET',event,404);
    await guest('GET',event+'/performances',404);
    await reviewer('GET',org+event,404);
    await reviewer('PATCH',event,404,{expectedVersion:1,title:'Change'});
    await staff('PATCH',event,200,{expectedVersion:1,title:'Evening lights'});
    assert.equal((await owner('PATCH',event,409,{expectedVersion:1,title:'Stale'})).error,'STALE_VERSION');
    assert.equal((await owner('GET',org+event,200)).title,'Evening lights');
  });

  await t.test('validates seat maps, creates accessible seats, enforces venue ownership', async () => {
    const invalid = {...hall,rows:[{...hall.rows[0],accessible:[1,5]}]};
    await staff('POST',org+'/venues',400,{...venue,hall:invalid});
    await staff('POST',org+'/venues',400,{...venue,timeZone:'Unknown/Location'});
    await staff('POST',org+'/venues',400,{...venue,hall:{...hall,rows:[hall.rows[0],hall.rows[0]]}});
    plan = await staff('POST',org+'/venues',201,venue);
    assert.equal(plan.seatCount,6);
    assert.equal((await db.query('SELECT FROM seats WHERE map_id=$1 AND accessible',[plan.mapId])).rowCount,1);
    await reviewer('POST','/venues/'+plan.id+'/halls',404,hall);
    await staff('POST','/venues/'+plan.id+'/halls',409,hall);
    await staff('POST','/venues/'+plan.id+'/halls',201,{...hall,name:'Hall 2'});
    await staff('PATCH','/venues/'+plan.id,200,{address:'2 Stage Road'});
    const {items:[location]} = await staff('GET',org+'/venues',200);
    assert.equal(location.plans.length,2);
    assert.deepEqual(location.plans[0].sections,{Main:4,Balcony:2});
    assert.equal(location.address,'2 Stage Road');
  });

  const time = hours => new Date(Date.now()+hours*3600000).toISOString();
  await t.test('incomplete pricing rolls back inventory and version, overlapping performances fail', async () => {
    show = {mapId:plan.mapId,expectedVersion:2,startsAt:time(48),endsAt:time(50),
      salesOpenAt:time(-1),salesCloseAt:time(47),currency:'INR',
      tiers:[{section:'Main',priceMinor:50000},{section:'Balcony',priceMinor:75000}]};
    const path = event+'/performances';
    await owner('POST',path,400,{...show,endsAt:show.startsAt});
    await owner('POST',path,400,{...show,tiers:[{section:'Main',priceMinor:5.5}]});
    await owner('POST',path,404,{...show,mapId:'00000000-0000-4000-8000-000000000022'});
    const failed = await owner('POST',path,400,{...show,tiers:[show.tiers[0]]});
    assert.equal(failed.error,'SECTION_PRICES_REQUIRED');
    assert.equal((await db.query('SELECT FROM performances WHERE event_id=$1',[eventId])).rowCount,0);
    assert.equal((await staff('POST',path,201,show)).version,3);
    await owner('PATCH','/venues/'+plan.id,409,{city:'Mumbai'});
    const conflict = await owner('POST',path,409,{...show,expectedVersion:3});
    assert.equal(conflict.error,'HALL_OCCUPIED');
    await owner('POST',path,201,{...show,startsAt:show.endsAt,endsAt:time(52),expectedVersion:3});
    const details = await owner('GET',org+event,200);
    assert.equal(details.performances.length,2);
    assert.equal(details.version,4);
    await guest('GET','/performances/'+details.performances[0].id+'/seats',404);
    assert.equal((await owner('POST',event+'/publish',403,{expectedVersion:4})).error,'HOST_NOT_VERIFIED');
    await guest('GET',event,404);
  });

  await t.test('revocation takes effect on an existing session and independent verification is audited', async () => {
    await owner('DELETE',member,204);
    await staff('GET',org+event,404);
    await staff('PATCH',event,404,{expectedVersion:4,title:'Change'});
    await reviewer('POST',verify,403,review);
    await reviewer('POST','/admin/challenge',202,{});
    await reviewer('POST','/admin/challenge/verify',200,{code:token});
    await reviewer('POST',verify,200,review);
    await reviewer('POST',verify,409,review);
    await reviewer('GET',org,404);
    const {rows:[audit]} = await db.query("SELECT actor_id FROM audit_log WHERE action='host.verify' AND target_id=$1",[id]);
    assert.equal(audit.actor_id,reviewerId);
    await guest('GET',event,404);
  });

  await t.test('concurrent publishes yield one public event, two outbox jobs and 12 independent seats', async () => {
    const publish = () => owner('POST',event+'/publish',[200,409],{expectedVersion:4});
    const results = await Promise.all([publish(),publish()]);
    assert.equal(results.filter(r=>r.status==='published' && r.version===5).length,1);
    assert.equal(results.filter(r=>r.error==='EVENT_NOT_DRAFT').length,1);
    const publicData = await guest('GET',event,200);
    assert.equal(publicData.title,'Evening lights');
    assert.equal(publicData.version,undefined);
    const {items:[slot],nextCursor} = await guest('GET',event+'/performances?limit=1',200);
    assert.equal(slot.salesOpen,true);
    assert.equal(slot.tiers.find(t=>t.section==='Main').priceMinor,50000);
    assert.equal(slot.timeZone,'Asia/Kolkata');
    assert.ok(nextCursor);
    assert.equal(slot.startsAt,show.startsAt);
    const seats = '/performances/'+slot.id+'/seats';
    const main = await guest('GET',seats+'?section=Main',200);
    assert.equal(main.items.length,4);
    assert.equal(main.items.filter(s => s.accessible).length,1);
    assert.ok(main.items.every(s => s.available && s.priceMinor===50000));
    assert.deepEqual(Object.keys(main.items[0]).sort(),
      ['accessible','available','currency','id','label','priceMinor','row','section','tier']);
    const head = await guest('GET',seats+'?limit=2',200);
    const tail = await guest('GET',seats+'?cursor='+head.nextCursor,200);
    assert.equal(new Set([...head.items,...tail.items].map(s=>s.id)).size,6);
    assert.equal((await guest('GET',event+'/performances?cursor='+nextCursor,200)).items.length,1);
    assert.equal((await db.query(`SELECT FROM public_inventory i JOIN public_performances p
      ON p.id=i.performance_id WHERE p.event_id=$1 AND i.available`,[eventId])).rowCount,12);
    const jobs = await db.query("SELECT destination FROM outbox WHERE payload->>'id'=$1 ORDER BY destination",[eventId]);
    assert.deepEqual(jobs.rows.map(j=>j.destination),['event_pages','search']);
    await owner('PATCH',event,409,{expectedVersion:5,title:'Too late'});
    await owner('DELETE',event+'?expectedVersion=5',409);
    await staff('GET',org+event,404);
  });

  await t.test('suspending the host hides all public projections and blocks new writes', async () => {
    await db.query("UPDATE hosts SET status='suspended' WHERE id=$1",[id]);
    await guest('GET',event,404);
    await guest('GET',event+'/performances',404);
    const {rows:[performance]} = await db.query('SELECT id FROM performances WHERE event_id=$1',[eventId]);
    await guest('GET','/performances/'+performance.id+'/seats',404);
    await owner('POST',events,403,draft);
    await db.query("UPDATE hosts SET status='verified' WHERE id=$1",[id]);
  });

  await t.test('two different drafts competing for one hall cannot both reserve a time slot', async () => {
    const a = await owner('POST',events,201,draft);
    const b = await owner('POST',events,201,draft);
    await owner('POST','/events/'+a.id+'/publish',409,{expectedVersion:1});
    const slot = {...show,startsAt:time(60),endsAt:time(62),expectedVersion:1};
    const schedule = e => owner('POST','/events/'+e.id+'/performances',[201,409],slot);
    const assigned = await Promise.all([schedule(a),schedule(b)]);
    assert.equal(assigned.filter(r=>r.error==='HALL_OCCUPIED').length,1);
    const winner = assigned.find(r=>r.id);
    await owner('DELETE','/events/'+winner.eventId+'/performances/'+winner.id+'?expectedVersion=2',200);
    const other = winner.eventId===a.id ? b : a;
    assert.equal((await schedule(other)).version,2);
    // Simulate a damaged import outside the HTTP API. Never publish a partial map.
    await db.query(`DELETE FROM performance_seats WHERE (performance_id,seat_id) IN (
      SELECT ps.performance_id,ps.seat_id FROM performance_seats ps
      JOIN performances p ON p.id=ps.performance_id WHERE p.event_id=$1 LIMIT 1)`, [other.id]);
    const failed = await owner('POST','/events/'+other.id+'/publish',409,{expectedVersion:2});
    assert.equal(failed.error,'INCOMPLETE_PERFORMANCE');
    await guest('GET','/events/'+other.id,404);
    await owner('DELETE','/events/'+other.id+'?expectedVersion=2',200);
    assert.equal((await owner('GET',org+'/events/'+other.id,200)).status,'archived');
  });
}
