import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import pg from 'pg';
import {SimpleSpanProcessor,InMemorySpanExporter} from '@opentelemetry/sdk-trace';
import {tracing} from '../../packages/platform/telemetry/tracing.js';
import {configuration} from '@ticketing/payments';
import {settle,runPaymentBatch} from '@ticketing/payments/worker.js';
import {grantRuntime} from '../../db/postgres/cli.js';
import {createApp} from '../../apps/api/src/app.js';
import {client} from './client.js';

export async function checkStudio(t,db,role,url) {
  const name='test_studio_'+randomUUID().replaceAll('-','');
  await db.query('CREATE ROLE '+name+' NOLOGIN');
  const as=r=>new pg.Pool({connectionString:url,options:'-c role='+r,max:5});
  const pool=as(role),worker=as(name);
  const server=createServer().listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const paymentEnv={PAYMENT_MODE:'local',TICKET_SIGNING_SECRET:randomUUID(),LOCAL_PAYMENT_WEBHOOK_SECRET:randomUUID()};
  const exporter=new InMemorySpanExporter();
  const telemetry=tracing({OTEL_SAMPLE_RATE:'1'},'test',new SimpleSpanProcessor({exporter}));
  let staffCode;
  const app=await createApp({telemetry,pool,origin,
    deliver:async(to,code,purpose)=>{if(purpose==='admin') staffCode=code;},secret:randomUUID(),paymentEnv,localPreview:true,
    log:e=>{if(e.event==='error') console.error(e.code);}});
  server.on('request',app);
  t.after(async()=>{
    server.close();
    await telemetry.shutdown();
    app.locals.closeSearch();
    await Promise.all([pool.end(),worker.end()]);
    await db.query('DROP OWNED BY '+name);
    await db.query('DROP ROLE '+name);
  });
  await grantRuntime(db,name,'payments');
  await worker.query('SELECT ticketing.payment_heartbeat()');
  await assert.rejects(worker.query('SELECT ticketing.search_heartbeat()'),{code:'42501'});
  async function account(label,{signIn=true}={}) {
    const {send}=client(server,origin);
    const login={email:'studio-'+label+'@example.test',password:randomUUID()};
    await send('GET','/csrf',200);
    const {id}=await send('POST','/users',201,{...login,name:label});
    if(signIn) await send('POST','/sessions',200,login);
    return {send,id,login};
  }
  const {send:owner,login}=await account('host85');
  const {send:buyer}=await account('buyer85');
  const {send:staff,id:staffId}=await account('member85');
  const key=()=>({'Idempotency-Key':randomUUID()});
  const approve=id=>db.query("SELECT approve_host($1,NULL,'Test verification')",[id]);
  async function purchase(show,seatIds,inspectHold,customer=buyer) {
    const hold=await customer('POST','/holds',201,{performanceId:show,expectedPriceVersion:1,seatIds},key());
    if(inspectHold) await inspectHold();
    const order=await customer('POST','/orders',201,{holdId:hold.id},key());
    const path='/orders/'+order.id+'/payment';
    const attempt=await customer('POST',path,201,{},key());
    await customer('POST',path+'/simulate',202,{attemptId:attempt.id,outcome:'captured'});
    await settle(worker,{...configuration(paymentEnv,origin),tracer:telemetry.tracer});
    const spans=exporter.getFinishedSpans();
    const consumer=spans.filter(s=>s.name==='payment.settle').at(-1);
    const request=spans.filter(s=>s.name.endsWith('/simulate')).at(-1);
    assert.equal(consumer.spanContext().traceId,request.spanContext().traceId);
    await customer('GET','/orders/'+order.id+'/tickets',200);
    return order.id;
  }
  const {id}=await owner('POST','/hosts',201,{name:'Studio 85',kind:'organization'});
  const base='/hosts/'+id;
  const member=base+'/members/'+staffId;
  const {mapId}=await owner('POST',base+'/venues',201,{name:'Studio Hall',city:'Surat (M Corp.) (Part)',address:'1 River Road',
    countryCode:'IN',timeZone:'Asia/Kolkata',hall:{name:'Main',rows:[{section:'Floor',label:'A',count:5}]}});
  const event=await owner('POST',base+'/events',201,{title:'Paper Skies',category:'concert'});
  const hours=n=>new Date(Date.now()+n*3600000).toISOString();
  const guest=client(server,origin).send;
  const find=()=>guest('GET','/events?sort=trending&q=paper+skies&city=Surat',200);
  const invalid=await owner('POST','/events/'+event.id+'/performances',400,{mapId,expectedVersion:1,
    startsAt:hours(48),endsAt:hours(50),salesOpenAt:hours(49),salesCloseAt:hours(51),
    currency:'INR',tiers:[{section:'Floor',priceMinor:25000}]});
  assert.deepEqual(invalid.fields.map(f=>f.field),['salesOpenAt','salesCloseAt']);
  const show=await owner('POST','/events/'+event.id+'/performances',201,{mapId,expectedVersion:1,
    salesOpenAt:hours(-1),salesCloseAt:hours(47),startsAt:hours(48),endsAt:hours(50),
    currency:'INR',tiers:[{section:'Floor',priceMinor:25000}]});
  const report=base+'/events/'+event.id+'/report';
  const bookings=base+'/performances/'+show.id+'/bookings';
  const read=async(send=owner)=>(await send('GET',report,200)).performances[0];
  await t.test('membership, role filtering and organization boundaries',async()=>{
    await client(server,origin).send('GET',report,401);
    await buyer('GET',report,404);
    await buyer('GET',base+'/overview',404);
    await buyer('GET',base+'/maps/'+mapId,404);
    const plan=await owner('GET',base+'/maps/'+mapId,200);
    assert.equal(plan.rows[0].count,5);
    await buyer('GET',bookings,404);
    await owner('GET',base+'/events/'+randomUUID()+'/report',404);
    const other=await owner('POST','/hosts',201,{name:'Unrelated',kind:'individual'});
    await owner('GET',report.replace(id,other.id),404);
    await owner('GET',bookings.replace(id,other.id),404);
    await owner('PUT',member,200,{role:'editor'});
    assert.ok(!('sales' in await read(staff)));
    await staff('GET',bookings,403);
    await owner('PUT',member,200,{role:'finance'});
    await staff('GET',bookings+'?limit=999',400);
    assert.equal((await read(staff)).sold,0);
    await owner('POST','/events/'+event.id+'/publish',403,{expectedVersion:2});
    assert.equal((await find()).items.length,0);
    await approve(id);
    assert.equal((await find()).items.length,0);
    await owner('POST','/events/'+event.id+'/publish',200,{expectedVersion:2});
    const listing=(await find()).items[0];
    assert.equal(listing.id,event.id);
    assert.equal(listing.performanceId,show.id);
    assert.equal(listing.hostId,id);
    assert.equal((await guest('GET','/events?city=Suratgarh&hostId='+id,200)).items.length,0);
    assert.equal((await guest('GET','/events?hostId='+id,200)).items[0].id,event.id);
    assert.equal((await guest('GET','/events/'+event.id,200)).title,'Paper Skies');
    assert.deepEqual(await owner('GET',base+'/overview',200),{drafts:0,published:1,venues:1});
  });
  await t.test('a held seat is not sold and a group payment counts only once',async()=>{
    const seats=(await buyer('GET','/performances/'+show.id+'/seats',200)).items.map(s=>s.id);
    const first=await purchase(show.id,seats.slice(0,2),async()=>{
      const snap=await read();
      assert.equal(snap.held,2);
      assert.equal(snap.available,3);
      assert.equal(snap.net,'0');
    });
    const second=await purchase(show.id,seats.slice(2,3));
    assert.deepEqual(await read(staff),{id:show.id,capacity:5,sold:3,available:2,held:0,
      occupancyPct:60,currency:'INR',sales:'75000',net:'75000',face:'75000',coupons:'0',commission:'3750',hostNet:'71250',refunds:'0',chargebacks:'0'});
    const page=await staff('GET',bookings+'?limit=1',200);
    assert.equal(page.nextCursor,second);
    const next=await staff('GET',bookings+'?limit=1&cursor='+page.nextCursor,200);
    const {createdAt,...record}=next.items[0];
    assert.deepEqual(record,{id:first,quantity:'2',currency:'INR',totalMinor:'50000',status:'confirmed',
      face:'50000',coupons:'0',commission:'2500',hostNet:'47500',rateBps:500});
    await owner('DELETE',member,204);
    await staff('GET',report,404);
    await staff('GET',bookings,404);
  });
  await t.test('late capture and compensation appear once without selling a seat',async()=>{
    const {items}=await buyer('GET','/performances/'+show.id+'/seats',200);
    const seat=items.find(s=>s.available);
    const hold=await buyer('POST','/holds',201,{performanceId:show.id,expectedPriceVersion:1,seatIds:[seat.id]},key());
    const order=await buyer('POST','/orders',201,{holdId:hold.id},key());
    const path='/orders/'+order.id+'/payment';
    const attempt=await buyer('POST',path,201,{},key());
    await db.query('UPDATE holds SET expires_at=clock_timestamp() WHERE id=$1',[hold.id]);
    await buyer('POST',path+'/simulate',202,{attemptId:attempt.id,outcome:'captured'});
    const config=configuration(paymentEnv,origin);
    assert.equal(await settle(worker,config),'refund_pending');
    await runPaymentBatch(worker,config,null,()=>{});
    const report=await read();
    assert.equal(report.sold,3);
    assert.equal(report.sales,'100000');
    assert.equal(report.refunds,'-25000');
    assert.equal(report.net,'75000');
    assert.equal((await owner('GET',bookings,200)).items.length,2);
  });
  await t.test('Phase 15 draft images are scoped, replaceable and removed atomically',async()=>{
    const data={title:'Private concert',category:'concert'};
    const headers={'content-type':'application/vnd.ticketing.draft+json'};
    const file=await readFile('apps/web/public/photos/band.webp');
    const thumbnail='data:image/webp;base64,'+file.toString('base64');
    const create=body=>owner('POST',base+'/events',415,{...data,thumbnail:body},headers);
    await create('data:image/webp;base64,ZmFrZQ==');
    await create(thumbnail.replace('webp','png'));
    await owner('POST',base+'/events',413,{...data,thumbnail:'x'.repeat(2900000)},headers);
    const draft=await owner('POST',base+'/events',201,{...data,thumbnail},headers);
    const path='/events/'+draft.id;
    const current=async()=> (await owner('GET',base+path,200)).posterAssetId;
    const first=await current();
    assert.match(first,/^thumb_/);
    await guest('GET',path+'/thumbnail/'+first,404);
    await buyer('GET',base+path+'/thumbnail/'+first,404);
    await buyer('PATCH',path,404,{thumbnail,expectedVersion:1},headers);
    await owner('PATCH',path,200,{title:'Renamed',expectedVersion:1});
    assert.equal(await current(),first);
    await owner('PATCH',path,409,{thumbnail:null,expectedVersion:1});
    assert.equal(await current(),first);
    await owner('PATCH',path,200,{thumbnail,expectedVersion:2},headers);
    assert.notEqual(await current(),first);
    await owner('GET',base+path+'/thumbnail/'+first,404);
    await owner('PATCH',path,200,{thumbnail:null,expectedVersion:3});
    assert.equal(await current(),null);
    assert.equal((await db.query('SELECT FROM event_thumbnails WHERE event_id=$1',[draft.id])).rowCount,0);
  });
  async function replay(phase,credentials,overrides={}) {
    const file=part=>readFile(new URL('../thunder/phase'+phase+'-'+part+'.json',import.meta.url),'utf8').then(JSON.parse);
    const env=Object.fromEntries((await file('local')).variables.map(v=>[v.name,v.value]));
    Object.assign(env,credentials,{hostId:id,eventId:event.id,performanceId:show.id,day:new Date().toISOString().slice(0,10)},overrides);
    const expand=s=>s.replace(/\{\{(\w+)\}\}/g,(_,k)=>{
      assert.ok(env[k],'Missing '+k);
      return env[k];
    });
    const {send}=client(server,origin);
    for(const request of (await file('collection')).requests) {
      const headers=Object.fromEntries(request.headers.map(h=>[h.name.toLowerCase(),expand(h.value)]));
      if(request.method!=='GET') assert.equal(headers['x-csrf-token'],env.csrfToken);
      const result=await send(request.method,expand(request.url).slice((env.baseUrl+'/api/v1').length),
        Number(request.tests[0].value),request.body?JSON.parse(expand(request.body.raw)):undefined,headers);
      if(result.csrfToken) env.csrfToken=result.csrfToken;
      if(request.url.endsWith('/admin/challenge')) env.code=staffCode;
    }
    return send;
  }
  await t.test('replay Host studio Thunder requests against the published event',()=>replay('8.5',login));
  const {checkCoupons}=await import('./coupons.js');
  await checkCoupons(t,{db,pool,worker,buyer,owner,guest,show,event,key,read,origin,server,login,
    config:configuration(paymentEnv,origin)});
  await t.test('Phase 14 reconciles partial and full coupons, a late refund and order allocations',async()=>{
    const backoffice=await account('finance14',{signIn:false});
    await db.query("INSERT INTO user_roles VALUES($1,'finance')",[backoffice.id]);
    // Continue with the elevated session returned by the Thunder collection.
    const send=await replay('14',backoffice.login);
    const day=days=>new Date(Date.now()+days*86400000).toISOString().slice(0,10);
    const range='?from='+day(-1)+'&to='+day(1)+'&currency=INR';
    const query=range+'&hostId='+id;
    const {totals}=await send('GET','/admin/reports'+query,200);
    const host=(await owner('GET',base+'/sales'+range,200)).totals;
    const performance=await read();
    for (const [k,v] of Object.entries({face:'125000',commission:'6250',coupons:'27500',hostNet:'118750',net:'97500'})) {
      for(const view of [totals,host,performance]) assert.equal(view[k],v,k);
    }
    assert.equal(totals.earnings,'6250');
    assert.equal(totals.profit,'-21250');
    assert.equal(totals.transactions,'6');
    assert.equal(host.profit,undefined);
    const list='/admin/transactions'+query+'&limit=2';
    await owner('GET',list,403);
    await send('GET','/admin/transactions'+query+'&limit=51',400);
    await send('GET',list+'&cursor='+randomUUID(),400);
    const help=await account('support14');
    await db.query("INSERT INTO user_roles VALUES($1,'support')",[help.id]);
    await help.send('POST','/admin/challenge',202,{});
    await help.send('POST','/admin/challenge/verify',200,{code:staffCode});
    await help.send('GET',list,403);
    const rows=[];
    let cursor;
    do {
      const page=await send('GET',list+(cursor?'&cursor='+cursor:''),200);
      rows.push(...page.items);
      cursor=page.nextCursor;
      assert.ok(rows.length<=6);
    } while(cursor);
    assert.equal(new Set(rows.map(r=>r.id)).size,6);
    for(const key of ['commission','hostNet','profit','coupons'])
      assert.equal(rows.reduce((n,r)=>n+BigInt(r[key]),0n).toString(),totals[key]);
    const discounted=rows.find(r=>r.couponCode==='PAPER10');
    const full=rows.find(r=>r.couponCode==='FREE95');
    assert.equal(discounted.hostNet,'23750');
    assert.equal(full.hostNet,discounted.hostNet);
    assert.equal(full.amount,'0');
    assert.equal(full.profit,'-23750');
    assert.equal(rows.find(r=>r.kind==='refund').commission,'0');
    await assert.rejects(db.query('UPDATE orders SET commission_bps=999 WHERE id=$1',[full.orderId]),{code:'23514'});
    await assert.rejects(db.query('DELETE FROM order_settlements WHERE order_id=$1',[full.orderId]),{code:'23514'});
    await db.query('BEGIN');
    try {
      await db.query("UPDATE orders SET status='refunded' WHERE id=$1",[full.orderId]);
      const {rows:[balance]}=await db.query('SELECT sum(platform_minor) platform,sum(host_minor) host FROM order_settlements WHERE order_id=$1',[full.orderId]);
      assert.deepEqual(balance,{platform:'0',host:'0'});
    } finally { await db.query('ROLLBACK'); }
  });
  await t.test('Phase 17 gates admit a confirmed seat once, even with competing operators',async()=>{
    const event=await owner('POST',base+'/events',201,{title:'Doors open',category:'concert'});
    const path='/events/'+event.id;
    const live=await owner('POST',path+'/performances',201,{mapId,expectedVersion:1,
      salesOpenAt:hours(-1),salesCloseAt:hours(1),startsAt:hours(1),endsAt:hours(3),
      currency:'INR',tiers:[{section:'Floor',priceMinor:25000}]});
    await owner('POST',path+'/publish',200,{expectedVersion:2});
    const seats=(await buyer('GET','/performances/'+live.id+'/seats',200)).items;
    const order=await purchase(live.id,seats.slice(0,4).map(s=>s.id));
    const tickets='/orders/'+order+'/tickets';
    const {items}=await buyer('GET',tickets,200);
    const {code}=items[0];
    const gate=base+'/performances/'+live.id+'/admission';
    const early=gate.replace(live.id,show.id);
    await guest('GET',gate,401);
    await buyer('POST',gate,404,{code});
    await owner('POST',gate,403,{code},{'x-csrf-token':'bad'});
    await owner('POST',gate,400,{code:items[0].id});
    assert.equal((await owner('POST',early,409,{code})).error,'ENTRY_TOO_EARLY');
    for (const role of ['viewer','finance','editor']) {
      await owner('PUT',member,200,{role});
      await staff('POST',gate,403,{code});
    }
    await owner('PUT',member,200,{role:'gate'});
    await staff('GET',gate.replace('admission','bookings'),403);
    await staff('POST',base+'/events',403,{title:'No',category:'test'});
    await staff('POST',gate,404,{code:code.slice(0,-1)+(code.endsWith('A')?'B':'A')});
    const earlier=await owner('GET',bookings,200);
    const valid=earlier.items.find(x=>x.status==='confirmed');
    const wrong=(await buyer('GET','/orders/'+valid.id+'/tickets',200)).items[0];
    assert.equal((await staff('POST',gate,404,{code:wrong.code})).error,'INVALID_TICKET');
    assert.equal((await staff('GET',gate,200)).admitted,0);
    const results=await Promise.all(Array.from({length:10},(_,i)=>
      (i%2?owner:staff)('POST',gate,[200,409],{code})));
    assert.equal(results.filter(r=>r.usedAt).length,1);
    assert.equal(results.filter(r=>r.error==='ALREADY_ADMITTED').length,9);
    const after=await staff('GET',gate,200);
    assert.equal(after.total,4);
    assert.equal(after.admitted,1);
    assert.equal(after.recent[0].label,items[0].label);
    assert.equal(JSON.stringify(after).includes(code),false);
    const refreshed=(await buyer('GET',tickets,200)).items;
    assert.equal(refreshed[0].status,'used');
    assert.equal(refreshed[0].code,undefined);
    assert.equal(refreshed[1].code,items[1].code);
    assert.equal((await db.query("SELECT FROM audit_log WHERE action='ticket.admit' AND target_id=$1",[items[0].id])).rowCount,1);
    await db.query("UPDATE tickets SET status='revoked' WHERE id=$1",[items[1].id]);
    await staff('POST',gate,404,{code:items[1].code});
    await owner('DELETE',member,204);
    await staff('POST',gate,404,{code:items[2].code});
    await db.query("UPDATE performances SET status='paused' WHERE id=$1",[live.id]);
    assert.equal((await owner('POST',gate,409,{code:items[2].code})).error,'ENTRY_CLOSED');
    await db.query("UPDATE performances SET status='on_sale' WHERE id=$1",[live.id]);
    await replay('17',login,{eventId:event.id,performanceId:live.id,entryCode:items[2].code});
    assert.equal((await owner('GET',gate,200)).admitted,2);
    const reports=await db.query(await readFile(new URL('../../db/postgres/inspect-admission.sql',import.meta.url),'utf8'));
    const summary=reports.at(-4).rows.find(r=>r.performance_id===live.id);
    assert.deepEqual([summary.issued,summary.admitted,summary.remaining],['3','2','1']);
    assert.equal(reports.at(-2).rowCount,0);
    const refunded=await purchase(live.id,[seats[4].id],null,staff);
    const ticket=(await staff('GET','/orders/'+refunded+'/tickets',200)).items[0];
    await db.query("UPDATE orders SET status='refunded' WHERE id=$1",[refunded]);
    await owner('POST',gate,404,{code:ticket.code});
    assert.equal((await owner('GET',gate,200)).total,3);
    await db.query(`UPDATE performances SET starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour',
      sales_open_at=now()-interval '4 hours',sales_close_at=now()-interval '2 hours' WHERE id=$1`,[live.id]);
    assert.equal((await owner('POST',gate,409,{code:items[3].code})).error,'ENTRY_CLOSED');
  });
  if(process.env.HOST_BROWSER==='1') {
    const {review}=await import('../e2e/studio.cjs');
    const reviewer=await account('independent-reviewer',{signIn:false});
    await db.query("INSERT INTO user_roles VALUES($1,'admin')",[reviewer.id]);
    const offline=()=>db.query("DELETE FROM worker_heartbeats WHERE service='payments'");
    async function drain() {
      const target=new URL(url);
      target.searchParams.set('options','-c role='+name);
      const {stdout}=await promisify(execFile)(process.execPath,['apps/worker/src/payments.js','--once'],{
        timeout:15000,env:{...process.env,...paymentEnv,APP_ORIGIN:origin,PAYMENT_DATABASE_URL:target.href}
      });
      const logs=stdout.trim().split('\n').map(line=>JSON.parse(line));
      assert.ok(logs.some(e=>e.event==='payment_event' && e.result==='confirmed'),stdout);
      assert.ok(logs.some(e=>e.event==='payments_drained' && e.processed>=1),stdout);
    }
    await t.test('Chrome host verification, publishing and checkout across a worker restart',()=>review({
      origin,staffId,buyer,purchase,reviewer:reviewer.login,code:()=>staffCode,offline,drain
    }));
  }
}
