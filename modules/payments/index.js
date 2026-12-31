import { traceParent } from '@ticketing/platform/telemetry/tracing.js';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import Stripe from 'stripe';
import { Problem } from '@ticketing/identity';
import { command } from '@ticketing/platform/postgres/index.js';

const digest = data => createHash('sha256').update(data).digest();
const mac = (secret, data) => createHmac('sha256',secret).update(data).digest();
const token = (secret,id) => 'tm1.'+id+'.'+mac(secret,'ticket:v1:'+id).toString('base64url');

export function configuration(env,origin,worker=false) {
  const mode=env.PAYMENT_MODE;
  if (!mode && !worker) return null;
  const signing=env.TICKET_SIGNING_SECRET;
  const local=mode==='local';
  const webhook=local ? env.LOCAL_PAYMENT_WEBHOOK_SECRET : env.PAYMENT_WEBHOOK_SECRET;
  if (env.PORTFOLIO==='1') {
    const db=new URL(worker?env.PAYMENT_DATABASE_URL:env.DATABASE_URL);
    if (!local || env.NODE_ENV!=='production' || !origin.startsWith('https://') ||
        db.username!==(worker?'demo_worker':'demo_api') || !/^\/tmp\/portfolio-[a-zA-Z0-9]+$/.test(db.searchParams.get('host')) ||
        !signing || signing.length<32 || !webhook || webhook.length<32 || signing===webhook)
      throw Error('Expected isolated portfolio simulator');
    return {mode,signing,webhook,origin};
  }
  if (!['local','stripe'].includes(mode) || env.NODE_ENV==='production'
    || (local && !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)))
    throw Error('Phase 7 supports local simulation and Stripe test mode only');
  if (!signing || signing.length<32 || signing===env.SESSION_SECRET || signing===webhook)
    throw Error('Set an independent TICKET_SIGNING_SECRET of at least 32 characters');
  if (!worker && (!webhook || webhook.length<32 || (!local && !webhook.startsWith('whsec_'))))
    throw Error('Missing or invalid payment webhook secret');
  if (worker && !local && !env.PAYMENT_API_KEY?.startsWith('sk_test_'))
    throw Error('A Stripe test key is required for the payment worker');
  return {mode,signing,webhook,origin};
}

export function start(db,orderId,key,mode) {
  return command(db,'SELECT begin_payment($1,$2,$3,$4) AS result',
    [orderId,mode,key,digest(JSON.stringify([orderId,mode]))]);
}

export const state=(db,id,attempt=null)=>command(db,`
  SELECT (SELECT CASE WHEN $2::uuid IS NULL THEN checkout_progress(o.id) ELSE payment_state(o.id,$2) END || jsonb_build_object('timeZone',p.time_zone,
    'venue',p.venue,'city',p.city,'hall',p.hall)
  FROM orders o LEFT JOIN public_performances p ON p.id=o.performance_id
  WHERE o.id=$1 AND o.buyer_id=actor_id()) AS result`,[id,attempt]);

export async function tickets(db,orderId,secret) {
  const rows=await command(db,'SELECT ticket_info($1) AS result',[orderId]);
  if (!rows.length) return null;
  const hashes=[];
  for (const row of rows) if (row.status==='valid') {
    row.code=token(secret,row.id);
    hashes.push({id:row.id,digest:digest(row.code).toString('hex')});
  }
  if (hashes.length && !await command(db,'SELECT match_passes($1,$2) AS result',[orderId,JSON.stringify(hashes)]))
    throw new Problem(503,'TICKET_KEY_MISMATCH');
  return {items:rows};
}

const proof=z.strictObject({
  id:z.string().min(1).max(255),attemptId:z.uuid(),orderId:z.uuid(),
  reference:z.string().min(1).max(255),kind:z.enum(['captured','failed']),
  amountMinor:z.int().positive(),currency:z.string().regex(/^[A-Z]{3}$/)
});
function validated(input) {
  const parsed=proof.safeParse(input);
  if (!parsed.success) throw new Problem(400,'INVALID_EVENT');
  return parsed.data;
}

// A provider status lookup and a webhook use the same normalized proof.
export function stripeProof(session,id) {
  if (session.livemode!==false || session.mode!=='payment' || session.metadata?.app!=='ticketmaster'
    || session.client_reference_id!==session.metadata.orderId || !session.id?.startsWith('cs_test_'))
    throw new Problem(400,'INVALID_EVENT');
  const captured=session.status==='complete' && session.payment_status==='paid';
  if (!captured && !(session.status==='expired' && session.payment_status==='unpaid')) return null;
  return validated({id,attemptId:session.metadata.attemptId,orderId:session.metadata.orderId,
    reference:session.id,kind:captured?'captured':'failed',amountMinor:session.amount_total,
    currency:session.currency?.toUpperCase()});
}

export function localSignature(raw,secret,time=Math.floor(Date.now()/1000)) {
  return 't='+time+',v1='+mac(secret,Buffer.concat([Buffer.from(time+'.'),raw])).toString('hex');
}

export function verify(raw,signature,config) {
  if (!Buffer.isBuffer(raw) || !signature) throw new Problem(400,'INVALID_SIGNATURE');
  const now=Math.floor(Date.now()/1000);
  if (config.mode==='stripe') {
    let event;
    try {
      event=Stripe.webhooks.constructEvent(raw,signature,config.webhook,300);
      const stamp=Number(signature.match(/(?:^|,)t=(\d+)(?:,|$)/)?.[1]);
      if (!Number.isSafeInteger(stamp) || Math.abs(now-stamp)>300) throw Error();
    } catch { throw new Problem(400,'INVALID_SIGNATURE'); }
    if (event.livemode!==false || event.account) throw new Problem(400,'INVALID_EVENT');
    if (!['checkout.session.completed','checkout.session.expired'].includes(event.type)) return null;
    return stripeProof(event.data.object,event.id);
  }
  const match=/^t=(\d{10}),v1=([a-f0-9]{64})$/.exec(signature);
  if (!match || Math.abs(now-Number(match[1]))>300
    || !timingSafeEqual(Buffer.from(signature),Buffer.from(localSignature(raw,config.webhook,match[1]))))
    throw new Problem(400,'INVALID_SIGNATURE');
  let input;
  try {input=JSON.parse(raw.toString());} catch {throw new Problem(400,'INVALID_EVENT');}
  return validated(input);
}

export const record=(db,mode,event)=>command(db,'SELECT ticketing.record_traced_event($1,$2,$3) AS result',[mode,event,traceParent()]);

export async function simulate(db,orderId,attemptId,kind,config) {
  const payment=await state(db,orderId,attemptId);
  if (!payment?.id || payment.provider!=='local' || config.mode!=='local') throw new Problem(404,'NOT_FOUND');
  const raw=Buffer.from(JSON.stringify({id:'event_'+attemptId,attemptId,orderId,kind,
    reference:'local_'+attemptId,currency:payment.currency,amountMinor:payment.amountMinor}));
  const event=verify(raw,localSignature(raw,config.webhook),config);
  return {accepted:await record(db,'local',event)};
}

export function newPasses(secret) {
  return Array.from({length:8},()=>{
    const id=randomUUID();
    return {id,digest:digest(token(secret,id)).toString('hex')};
  });
}
