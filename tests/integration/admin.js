import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import pg from 'pg';
import { createApp } from '../../apps/api/src/app.js';
import { client } from './client.js';

export async function checkAdmin(t,db,role,url) {
  const pool=new pg.Pool({connectionString:url,options:'-c role='+role,max:4});
  const origin='http://127.0.0.1:8001';
  const mail=new Map();
  const app=await createApp({pool,origin,secret:randomBytes(32).toString('hex'),
    deliver:async(to,token)=>mail.set(to,token),
    log:entry=>{if(entry.event==='error') console.error(entry.code);}});
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{ server.close(); app.locals.closeSearch(); await pool.end(); });
  const reason='Phase eight integration review';
  async function account(name,role) {
    const {send}=client(server,origin);
    const login={email:'phase8-'+name+'@example.test',password:'Local ticketing 123!'};
    await send('GET','/csrf',200);
    const {id}=await send('POST','/users',201,{name,...login});
    if(role) await db.query('INSERT INTO user_roles VALUES ($1,$2)',[id,role]);
    await send('POST','/sessions',200,login);
    return {id,send,login};
  }
  async function unlock({send,login}) {
    assert.deepEqual(await send('POST','/admin/challenge',202,{}),{accepted:true});
    const code=mail.get(login.email);
    assert.match(code,/^\d{8}$/);
    await send('POST','/admin/challenge/verify',200,{code});
    await send('POST','/admin/challenge/verify',403,{code});
  }
  const staff=await account('ops8','admin'), admin=staff.send;
  const buyer=await account('buyer8'), finance=await account('finance8','finance');
  const support=await account('support8','support');
  await client(server,origin).send('GET','/admin/users',401);
  await buyer.send('POST','/admin/challenge',403,{});
  await buyer.send('GET','/admin/users',403);
  assert.equal((await admin('GET','/admin/users',403)).error,'STEP_UP_REQUIRED');
  await admin('POST','/admin/challenge',403,{}, {'x-csrf-token':'bad'});
  await admin('POST','/admin/challenge',202,{});
  const token=mail.get(staff.login.email);
  const wrong=token==='11111111'?'22222222':'11111111';
  for (let i=0;i<5;i++) await admin('POST','/admin/challenge/verify',403,{code:wrong});
  await admin('POST','/admin/challenge/verify',403,{code:token});
  await unlock(staff);
  await unlock(finance);
  await unlock(support);
  for (const statement of ['SELECT * FROM ticketing.ledger_entries','SELECT * FROM ticketing.order_settlements',
    'SELECT * FROM ticketing.financial_activity','SELECT * FROM ticketing.settlement_quotes','SELECT * FROM ticketing.audit_log',
    "SELECT ticketing.admin_verify_host(NULL,'hello')","SELECT ticketing.staff_change('users','{}')"])
    await assert.rejects(pool.query(statement),{code:'42501'});

  await t.test('least privilege, private fields, cursor and account lifecycle',async()=>{
    await finance.send('GET','/admin/users',403);
    await support.send('GET','/admin/audit',403);
    await support.send('GET','/admin/users',200);
    const first=await admin('GET','/admin/users?limit=1',200);
    assert.deepEqual(Object.keys(first.items[0]).sort(),['email','id','name','roles','status']);
    const next=await admin('GET','/admin/users?cursor='+first.nextCursor+'&limit=1',200);
    assert.notEqual(first.items[0].id,next.items[0].id);
    await admin('GET','/admin/users?limit=200',400);
    const data={name:'Guest Eight',email:'invite8@example.test',reason};
    await admin('POST','/admin/users',400,{...data,role:'admin'});
    const created=await admin('POST','/admin/users',201,data);
    await admin('POST','/admin/users',409,data);
    await admin('PATCH','/admin/users/'+created.id,200,{action:'close',reason});
    await admin('PATCH','/admin/users/'+created.id,409,{action:'restore',reason});
    const change={action:'suspend',reason};
    await admin('PATCH','/admin/users/'+staff.id,403,change);
    await admin('PATCH','/admin/users/'+finance.id,403,change);
    const path='/admin/users/'+buyer.id;
    await support.send('PATCH',path,403,change);
    await admin('PATCH',path,200,change);
    await buyer.send('GET','/me',401);
    await admin('PATCH',path,200,{action:'restore',reason});
    await buyer.send('GET','/me',401);
    await buyer.send('POST','/sessions',200,buyer.login);
  });

  const org=await admin('POST','/admin/hosts',201,{ownerId:buyer.id,kind:'organization',name:'Phase Eight',reason});
  const host='/admin/hosts/'+org.id;
  const sales='/hosts/'+org.id+'/sales';
  await t.test('host lifecycle, versioned draft, support tasks and offer rules',async()=>{
    await admin('PATCH',host,409,{action:'restore',reason});
    await admin('POST',host+'/verify',200,{reason});
    await admin('PATCH',host,200,{action:'suspend',reason});
    await admin('PATCH',host,200,{action:'restore',reason});
    const event=await admin('POST','/admin/events',201,{name:'Concert Eight',hostId:org.id,category:'concert',reason});
    const path='/admin/events/'+event.id;
    await admin('PATCH',path,200,{action:'rename',name:'New title',expectedVersion:1,reason});
    await admin('PATCH',path,409,{action:'archive',expectedVersion:1,reason});
    const offer={code:'EIGHT',eventId:event.id,discountBps:800,startsAt:'2030-01-01T00:00:00Z',endsAt:'2030-01-05T00:00:00Z',reason};
    await admin('POST','/admin/offers',400,{...offer,discountBps:10001});
    await admin('POST','/admin/offers',201,offer);
    await admin('GET','/admin/offers',200);
    await admin('PATCH',path,200,{action:'archive',expectedVersion:2,reason});
    const task=await support.send('POST','/admin/tasks',201,{name:'Check fixtures',reason});
    await support.send('PATCH','/admin/tasks/'+task.id,200,{action:'done',reason});
    await support.send('PATCH','/admin/tasks/'+task.id,409,{action:'cancelled',reason});
    for (const path of ['tasks','events','hosts','audit']) await admin('GET','/admin/'+path,200);
    assert.equal((await admin('GET','/admin/audit?q='+task.id,200)).items.length,2);
  });

  await t.test('signed totals, currency, date range, tenant isolation and retry-safe expense',async()=>{
    const day=new Date().toISOString().slice(0,10);
    const query='?currency=INR&from='+day+'&to='+day;
    const report='/admin/reports'+query+'&hostId='+org.id;
    await db.query(`INSERT INTO ledger_entries(host_id,effect_key,kind,amount_minor,currency,created_at) VALUES
      ($1,'test8-sale','sale',9007199254740993,'INR',now()),($1,'test8-refund','refund',-100,'INR',now()),
      ($1,'test8-other','sale',1,'EUR',now()),($1,'test8-old','sale',99,'INR',now()-interval '2 days'),
      ($1,'test8-fee','fee',40,'INR',now())`,[org.id]);
    const key={'Idempotency-Key':randomUUID()};
    const entry={hostId:org.id,kind:'cost',amountMinor:51,currency:'INR',reason};
    await admin('POST','/admin/entries',400,entry);
    await finance.send('POST','/admin/entries',403,entry,key);
    const submit=()=>admin('POST','/admin/entries',201,entry,key);
    const [a,b]=await Promise.all([submit(),submit()]);
    assert.deepEqual(a,b);
    await admin('POST','/admin/entries',409,{...entry,amountMinor:1},key);
    await support.send('GET',report,403);
    await admin('GET','/admin/reports?currency=INR&from=2020-01-01&to=2023-01-01',400);
    const result=await finance.send('GET',report,200);
    const transactions='/admin/transactions'+query+'&hostId='+org.id;
    const activity=await admin('GET',transactions,200);
    assert.equal(activity.items.length,4);
    assert.equal(activity.items.find(e=>e.kind==='cost').profit,'-51');
    assert.equal(activity.items.find(e=>e.kind==='sale').amount,'9007199254740993');
    assert.equal(result.totals.profit,'-11');
    assert.equal(result.totals.net,'9007199254740893');
    assert.equal(result.days.length,1);
    await admin('GET',sales+query,404);
    await db.query("INSERT INTO host_members VALUES($1,$2,'viewer')",[org.id,finance.id]);
    await finance.send('GET',sales+query,403);
    await db.query("UPDATE host_members SET role='finance' WHERE host_id=$1 AND user_id=$2",[org.id,finance.id]);
    const memberView=await finance.send('GET',sales+query,200);
    const scoped=await buyer.send('GET',sales+query,200);
    assert.deepEqual(memberView,scoped);
    assert.equal(scoped.totals.net,result.totals.net);
    assert.ok(!('profit' in scoped.totals) && !('costs' in scoped.days[0]));
    assert.equal((await admin('GET','/admin/audit?q='+a.id,200)).items.length,1);
  });

  await t.test('an unexpired reservation blocks moderation until release',async()=>{
    const seed=await readFile(new URL('../../db/postgres/seeds/booking.sql',import.meta.url),'utf8');
    // Separate the demo from earlier phases that already sold seats.
    const isolated=seed.replaceAll('00000000-0000-4000-8000-00000000006','80000000-0000-4000-8000-00000000006')
      .replaceAll('00000000-0000-4000-8000-0000000006','80000000-0000-4000-8000-0000000006');
    await db.query(isolated);
    const event='80000000-0000-4000-8000-000000000060';
    const {items:[show]}=await buyer.send('GET','/events/'+event+'/performances',200);
    const {items:[seat]}=await buyer.send('GET','/performances/'+show.id+'/seats',200);
    const hold=await buyer.send('POST','/holds',201,{performanceId:show.id,seatIds:[seat.id],expectedPriceVersion:1},
      {'Idempotency-Key':randomUUID()});
    const path='/admin/events/'+event;
    const pause={action:'pause',expectedVersion:4,reason};
    assert.equal((await admin('PATCH',path,409,pause)).error,'ACTIVE_HOLDS');
    await admin('PATCH','/admin/users/'+buyer.id,409,{action:'suspend',reason});
    await buyer.send('DELETE','/holds/'+hold.id,200);
    const paused=await admin('PATCH',path,200,pause);
    await admin('PATCH',path,200,{action:'resume',expectedVersion:paused.version,reason});
  });

  await t.test('replay the exported Thunder Client walkthrough against Express',async()=>{
    const {requests}=JSON.parse(await readFile(new URL('../thunder/phase8-collection.json',import.meta.url),'utf8'));
    const {variables}=JSON.parse(await readFile(new URL('../thunder/phase8-local.json',import.meta.url),'utf8'));
    const env=Object.fromEntries(variables.map(({name,value})=>[name,value]));
    env.day=new Date().toISOString().slice(0,10);
    env.password=randomUUID();
    const expand=text=>text.replace(/\{\{(\w+)\}\}/g,(_,name)=>{
      assert.ok(env[name],'Missing variable '+name);
      return env[name];
    });
    const thunder=client(server,origin);
    let feeId;
    for (const [index,request] of requests.entries()) {
      const step=index+1;
      const url=expand(request.url).slice(env.baseUrl.length);
      const status=Number(request.tests[0].value);
      if (step===1) {
        const ready=await fetch('http://127.0.0.1:'+server.address().port+url);
        assert.equal(ready.status,status);
        assert.equal((await ready.json()).status,'ready');
        continue;
      }
      const headers=Object.fromEntries(request.headers.map(({name,value})=>[name.toLowerCase(),expand(value)]));
      if (request.method!=='GET') assert.equal(headers['x-csrf-token'],env.csrfToken);
      const result=await thunder.send(request.method,url.slice('/api/v1'.length),status,
        request.body?JSON.parse(expand(request.body.raw)):undefined,headers);
      if(result.csrfToken) env.csrfToken=result.csrfToken;
      if(step===6) {
        const {rows:[{id}]}=await db.query('SELECT id FROM users WHERE email=$1',[env.email]);
        await db.query("INSERT INTO user_roles VALUES($1,'admin')",[id]);
        await db.query('UPDATE sessions SET revoked_at=now() WHERE user_id=$1',[id]);
      }
      if(step===11) env.code=mail.get(env.email);
      const variable=({16:'buyerId',19:'hostId',22:'eventId',25:'taskId'})[step];
      if(variable) env[variable]=result.id;
      if(step===28) feeId=result.id;
      if(step===29) assert.equal(result.id,feeId);
      if(step===32) assert.equal(result.totals.profit,'7500');
    }
  });

  await t.test('session rotation removes approval and expiry is enforced',async()=>{
    await admin('POST','/sessions/refresh',200,{});
    await admin('GET','/admin/tasks',403);
    await unlock(staff);
    await db.query('UPDATE sessions SET admin_until=now() WHERE user_id=$1',[staff.id]);
    await admin('GET','/admin/tasks',403);
  });
}
