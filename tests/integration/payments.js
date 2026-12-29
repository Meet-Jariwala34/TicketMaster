import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import pg from 'pg';
import Stripe from 'stripe';
import { client } from './client.js';
import { createApp } from '../../apps/api/src/app.js';
import { grantRuntime } from '../../db/postgres/cli.js';
import { configuration, localSignature } from '@ticketing/payments';
import { settle, runPaymentBatch } from '@ticketing/payments/worker.js';

const origin='http://127.0.0.1:8001';
const secret=()=>randomBytes(32).toString('hex');
const key=()=>({'Idempotency-Key':randomUUID()});
const path=id=>'/orders/'+id+'/payment';
const passes=id=>'/orders/'+id+'/tickets';
const env={PAYMENT_MODE:'local',TICKET_SIGNING_SECRET:secret(),LOCAL_PAYMENT_WEBHOOK_SECRET:secret()};
const config=configuration(env,origin);

export async function checkPayments(t,db,role,url) {
  const name='test_payment_'+randomUUID().replaceAll('-','');
  await db.query('CREATE ROLE '+name+' NOLOGIN');
  const poolFor=role=>new pg.Pool({connectionString:url,options:'-c role='+role,max:5});
  const pool=poolFor(role),worker=poolFor(name),servers=[];
  t.after(async()=>{
    for (const server of servers) server.close();
    await Promise.all([pool.end(),worker.end()]);
    await db.query('DROP OWNED BY '+name);
    await db.query('DROP ROLE '+name);
  });
  await grantRuntime(db,name,'payments');
  await db.query(await readFile(new URL('../../db/postgres/seeds/booking.sql',import.meta.url),'utf8'));
  const session=secret();
  async function server(paymentEnv) {
    const app=await createApp({pool,origin,secret:session,paymentEnv,log:entry=>{
      if (entry.event==='error') console.error(entry.code);
    }});
    const server=app.listen(0,'127.0.0.1');
    await once(server,'listening');
    servers.push(server);
    return server;
  }
  const local=await server(env);
  const guest=client(local,origin).send;
  const show=(await guest('GET','/events/00000000-0000-4000-8000-000000000060/performances',200)).items[0];
  const seats=(await guest('GET','/performances/'+show.id+'/seats',200)).items.map(s=>s.id);
  async function buyer(name,api=local) {
    const {send}=client(api,origin);
    const login={email:name+'@example.test',password:'Only for testing 123!'};
    await send('GET','/csrf',200);
    await send('POST','/users',201,{name,...login});
    await send('POST','/sessions',200,login);
    return send;
  }
  const a=await buyer('pay-a'),b=await buyer('pay-b');
  async function order(send,...positions) {
    const {id}=await send('POST','/holds',201,{performanceId:show.id,expectedPriceVersion:1,
      seatIds:positions.map(n=>seats[n])},key());
    return send('POST','/orders',201,{holdId:id},key());
  }
  const start=(send,id,headers=key(),status=201)=>send('POST',path(id),status,{},headers);
  const simulate=(send,p,outcome='captured',status=202)=>send('POST',path(p.orderId)+'/simulate',
    status,{attemptId:p.id,outcome});
  const lookup=(send,id)=>send('GET',path(id),200);
  const receive=(event,sig=localSignature(Buffer.from(JSON.stringify(event)),config.webhook),status=200)=>
    guest('POST','/webhooks/local',status,event,{'X-Payment-Signature':sig});
  const proof=p=>({id:randomUUID(),attemptId:p.id,orderId:p.orderId,kind:'captured',
    reference:'local_'+p.id,amountMinor:p.amountMinor,currency:p.currency});
  const process=()=>settle(worker,config);
  const rows=async(sql,id)=>(await db.query(sql,[id])).rows;

  await t.test('buyer scope, price integrity, CSRF and separate worker privileges',async()=>{
    const o=await order(a,0);
    await guest('GET','/csrf',200);
    await start(guest,o.id,key(),401);
    await start(b,o.id,key(),404);
    await start(a,o.id,{},400);
    await start(a,o.id,{...key(),'X-CSRF-Token':''},403);
    await a('POST',path(o.id),400,{amountMinor:1},key());
    await a('GET',passes(o.id),404);
    await b('GET',path(o.id),404);
    await assert.rejects(pool.query("SELECT ticketing.settle_payment('local','event','[]')"),{code:'42501'});
    await assert.rejects(worker.query('SELECT * FROM ticketing.users'),{code:'42501'});
    await assert.rejects(pool.query('SELECT * FROM ticketing.payment_attempts'),{code:'42501'});
    await a('DELETE','/holds/'+o.holdId,200);
    await start(a,o.id,key(),409);
  });
  await t.test('simultaneous starts and duplicate events produce one sale and one QR per seat',async()=>{
    const o=await order(a,1,2);
    const k=key();
    const [p,retry,another]=await Promise.all([start(a,o.id,k),start(a,o.id,k),start(a,o.id)]);
    assert.deepEqual(p,retry);
    assert.equal(another.id,p.id);
    assert.equal(p.amountMinor,130000);
    assert.equal((await start(a,randomUUID(),k,409)).error,'IDEMPOTENCY_CONFLICT');
    await simulate(b,p,'captured',404);
    const event=proof(p);
    const raw=Buffer.from(JSON.stringify(event));
    await receive(event,'invalid',400);
    await receive(event,localSignature(raw,config.webhook,Math.floor(Date.now()/1000)-301),400);
    await receive({...event,amountMinor:1},localSignature(raw,config.webhook),400);
    assert.equal(await process(),null);
    assert.equal((await receive(event)).accepted,true);
    assert.equal((await receive(event)).accepted,false);
    const changed={...event,kind:'failed'};
    await receive(changed,localSignature(Buffer.from(JSON.stringify(changed)),config.webhook),409);
    // Simulate a worker failing between capture and ticket issuance.
    await assert.rejects(worker.query("SELECT ticketing.settle_payment('local',$1,'[]')",[event.id]),{code:'23502'});
    assert.equal((await lookup(a,o.id)).status,'pending');
    assert.equal((await rows('SELECT * FROM ledger_entries WHERE attempt_id=$1',p.id)).length,0);
    assert.equal((await rows('SELECT processed_at FROM payment_inbox WHERE provider_event_id=$1',event.id))[0].processed_at,null);
    await receive(proof(p));
    assert.equal((await lookup(a,o.id)).orderStatus,'pending_payment');
    await a('GET',passes(o.id),404);
    const settled=await Promise.all([process(),process()]);
    assert.deepEqual(settled.sort(),['confirmed','duplicate']);
    const state=await lookup(a,o.id);
    assert.equal(state.status,'captured');
    assert.equal(state.timeZone,'Asia/Kolkata');
    assert.equal(state.orderStatus,'confirmed');
    const {items}=await a('GET',passes(o.id),200);
    assert.equal(items.length,2);
    assert.notEqual(items[0].code,items[1].code);
    assert.deepEqual((await a('GET',passes(o.id),200)).items,items);
    const sold=await rows('SELECT id,token_digest FROM tickets WHERE order_id=$1',o.id);
    for (const ticket of sold) assert.deepEqual(ticket.token_digest,
      createHash('sha256').update(items.find(i=>i.id===ticket.id).code).digest());
    await b('GET',passes(o.id),404);
    await guest('GET',passes(o.id),401);
    await receive({...proof(p),kind:'failed'});
    assert.equal(await process(),'duplicate');
    assert.equal((await lookup(a,o.id)).status,'captured');
    assert.equal((await rows('SELECT * FROM ledger_entries WHERE attempt_id=$1',p.id)).length,1);
    assert.equal((await rows("SELECT * FROM outbox WHERE effect_key='confirmed:'||$1",o.id)).length,1);
    assert.equal((await rows('SELECT * FROM performance_seats WHERE order_id=$1',o.id)).length,2);
    await start(a,o.id,key(),409);
    assert.deepEqual(await start(a,o.id,k),p);
  });
  await t.test('signed mismatches go to review and cannot issue tickets',async()=>{
    const o=await order(a,3);
    const p=await start(a,o.id);
    for (const patch of [{amountMinor:1},{currency:'USD'},{reference:'other'},{orderId:randomUUID()}]) {
      await receive({...proof(p),...patch});
      assert.equal(await process(),'review');
    }
    assert.equal((await lookup(a,o.id)).status,'pending');
    await a('GET',passes(o.id),404);
    await a('DELETE','/holds/'+o.holdId,200);
  });
  await t.test('decline, same-key replay and retry with a fresh attempt before expiry',async()=>{
    const o=await order(a,4);
    const k=key(),p=await start(a,o.id,k);
    assert.equal((await lookup(a,o.id)).submitted,false);
    await simulate(a,p,'failed');
    assert.equal((await lookup(a,o.id)).submitted,true);
    await b('GET',path(o.id),404);
    assert.equal(await process(),'failed');
    assert.equal((await lookup(a,o.id)).status,'failed');
    assert.deepEqual(await start(a,o.id,k),p);
    const next=await start(a,o.id);
    assert.notEqual(next.id,p.id);
    assert.equal((await lookup(a,o.id)).submitted,false);
    assert.equal((await simulate(a,next)).accepted,true);
    assert.equal((await simulate(a,next)).accepted,false);
    assert.equal((await lookup(a,o.id)).submitted,true);
    await worker.query('SELECT ticketing.payment_heartbeat()');
    assert.equal((await lookup(a,o.id)).workerRecent,true);
    assert.equal(await process(),'confirmed');
    assert.equal((await a('GET',passes(o.id),200)).items.length,1);
  });
  await t.test('a late capture is compensated once and cannot claim the replacement buyer’s seat',async()=>{
    const o=await order(a,5);
    const p=await start(a,o.id);
    await db.query('UPDATE holds SET expires_at=clock_timestamp() WHERE id=$1',[o.holdId]);
    const replacement=await order(b,5);
    await simulate(a,p);
    assert.equal(await process(),'refund_pending');
    assert.equal((await lookup(a,o.id)).refundStatus,'pending');
    await receive(proof(p));
    assert.equal(await process(),'duplicate');
    await Promise.all([1,2].map(()=>runPaymentBatch(worker,config,null,()=>{})));
    const live=await lookup(a,o.id);
    assert.equal(live.refundStatus,'succeeded');
    assert.equal(live.orderStatus,'expired');
    assert.equal(live.status,'refunded');
    assert.equal((await rows('SELECT * FROM refunds WHERE attempt_id=$1',p.id)).length,1);
    assert.equal((await rows('SELECT sum(amount_minor) AS net FROM ledger_entries WHERE attempt_id=$1',p.id))[0].net,'0');
    await a('GET',passes(o.id),404);
    assert.equal((await rows('SELECT hold_id FROM performance_seats WHERE hold_id=$1',replacement.holdId)).length,1);
    await b('DELETE','/holds/'+replacement.holdId,200);
  });
  await t.test('complimentary checkout issues a ticket without inventing a payment',async()=>{
    await db.query("UPDATE price_tiers SET price_minor=0 WHERE performance_id=$1 AND name='Balcony'",[show.id]);
    const o=await order(b,48);
    assert.equal(o.totalMinor,0);
    assert.equal((await start(b,o.id)).provider,'free');
    assert.equal(await settle(worker,config,'free'),'confirmed');
    assert.equal((await b('GET',passes(o.id),200)).items.length,1);
    assert.equal((await rows('SELECT FROM payment_attempts WHERE order_id=$1',o.id)).length,0);
  });
  await t.test('Stripe test Checkout verifies SDK signatures, reconciles missed delivery and refunds late charges',async()=>{
    const paymentEnv={...env,PAYMENT_MODE:'stripe',PAYMENT_WEBHOOK_SECRET:'whsec_'+secret()};
    const cfg=configuration(paymentEnv,origin);
    const api=await server(paymentEnv);
    const send=await buyer('stripe-buyer',api);
    const guest=client(api,origin).send;
    const sessions=new Map(),keys=new Set();
    const stripe={checkout:{sessions:{
      async create(data,options) {
        assert.ok(options.idempotencyKey.startsWith('pay:'));
        keys.add(options.idempotencyKey);
        const {currency,unit_amount}=data.line_items[0].price_data;
        const id='cs_test_'+data.metadata.attemptId;
        const session={id,livemode:false,status:'open',payment_status:'unpaid',currency,mode:'payment',
          amount_total:unit_amount,metadata:data.metadata,client_reference_id:data.client_reference_id,
          url:'https://checkout.stripe.com/c/pay/'+id};
        sessions.set(id,session);
        return session;
      },
      async retrieve(id) {return sessions.get(id);}
    }},refunds:{async create(data,options) {
      assert.ok(options.idempotencyKey.startsWith('refund:'));
      return {id:'re_test',status:'succeeded',...data};
    }}};
    const drain=()=>runPaymentBatch(worker,cfg,stripe,()=>{});
    async function pay(position) {
      const orderInfo=await order(send,position);
      const p=await start(send,orderInfo.id);
      await simulate(send,p,'captured',404);
      await drain();
      const session=sessions.get('cs_test_'+p.id);
      assert.equal((await lookup(send,p.orderId)).checkoutUrl,session.url);
      Object.assign(session,{status:'complete',payment_status:'paid',payment_intent:'pi_'+p.id});
      return {session,orderInfo,p};
    }
    const {session,orderInfo}=await pay(6);
    const body={id:'evt_'+randomUUID(),type:'checkout.session.completed',livemode:false,data:{object:session}};
    const signature=Stripe.webhooks.generateTestHeaderString({payload:JSON.stringify(body),secret:cfg.webhook});
    await guest('POST','/webhooks/stripe',400,{...body,id:'changed'},{'Stripe-Signature':signature});
    await guest('POST','/webhooks/stripe',200,body,{'Stripe-Signature':signature});
    await drain();
    assert.equal((await lookup(send,orderInfo.id)).orderStatus,'confirmed');
    assert.equal((await send('GET',passes(orderInfo.id),200)).items.length,1);
    const late=await pay(7);
    await send('DELETE','/holds/'+late.orderInfo.holdId,200);
    await db.query("UPDATE payment_attempts SET check_after=now() WHERE id=$1",[late.p.id]);
    await drain();
    await drain();
    const state=await lookup(send,late.p.orderId);
    assert.equal(state.refundStatus,'succeeded');
    assert.equal(state.orderStatus,'cancelled');
    assert.equal(keys.size,2);
  });
}
