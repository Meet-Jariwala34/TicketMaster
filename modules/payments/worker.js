import { consume } from '@ticketing/platform/telemetry/tracing.js';
import Stripe from 'stripe';
import { withActor, command } from '@ticketing/platform/postgres/index.js';
import { newPasses, record, stripeProof } from './index.js';

export function stripeClient(env) {
  return new Stripe(env.PAYMENT_API_KEY,{timeout:5000,maxNetworkRetries:1});
}

async function checkout(pool,job,config,stripe) {
  const sessions=stripe.checkout.sessions;
  let session;
  if (!job.reference) {
    if (!job.live) {
      // Never initiate a charge for an expired order. A lost creation response
      // can mean a session exists, so flag that case for reconciliation.
      if (job.checks>1) throw Error('Unresolved checkout');
      await pool.query('SELECT ticketing.defer_payment_job($1,$2,$3,true)',[job.type,job.id,job.checks]);
      return;
    }
    const url=config.origin+'/local/discover/?event='+job.eventId+'&show='+job.performanceId+'&order='+job.orderId;
    session=await sessions.create({
      mode:'payment',payment_method_types:['card'],client_reference_id:job.orderId,
      metadata:{app:'ticketmaster',orderId:job.orderId,attemptId:job.id},
      line_items:[{quantity:1,price_data:{currency:job.currency.toLowerCase(),unit_amount:job.amountMinor,
        product_data:{name:'TicketMaster · Reserved seats'}}}],
      success_url:url,cancel_url:url
    },{idempotencyKey:job.key});
  } else {
    session=await sessions.retrieve(job.reference);
  }
  if (session.livemode!==false || !session.id.startsWith('cs_test_') ||
    session.metadata?.attemptId!==job.id || session.metadata?.orderId!==job.orderId ||
    session.amount_total!==job.amountMinor || session.currency?.toUpperCase()!==job.currency)
    throw Error('Unmatched checkout');
  if (!job.live && session.status==='open') {
    session=await sessions.expire(session.id,{}, {idempotencyKey:'expire:'+job.id});
  }
  const event=stripeProof(session,'lookup_'+session.id+'_'+session.status);
  const url=session.status==='open' ? session.url : null;
  if (url && new URL(url).origin!=='https://checkout.stripe.com') throw Error('Invalid checkout URL');
  await withActor(pool,null,async db=>{
    await db.query('SELECT checkout_session($1,$2,$3)',[job.id,session.id,url]);
    if (event) await record(db,'stripe',event);
  });
}

async function refund(pool,job,config,stripe) {
  let reference='local_refund_'+job.id;
  if (config.mode==='stripe') {
    const session=await stripe.checkout.sessions.retrieve(job.reference);
    if (session.livemode!==false || session.id!==job.reference || session.payment_status!=='paid' ||
        session.amount_total!==job.amountMinor || !session.payment_intent) throw Error('Unmatched refund');
    // A retried create can return an old pending snapshot. Read its current state.
    const result=await stripe.refunds.create({payment_intent:session.payment_intent,amount:job.amountMinor},
      {idempotencyKey:job.key});
    const applied=result.status==='succeeded' ? result : await stripe.refunds.retrieve(result.id);
    if (applied.status!=='succeeded' || applied.amount!==job.amountMinor ||
      applied.payment_intent!==session.payment_intent) throw Error('Refund unresolved');
    reference=applied.id;
  }
  await pool.query('SELECT ticketing.finish_refund($1,$2)',[job.id,reference]);
}

export async function settle(pool,config,mode=config.mode) {
  return withActor(pool,null,async db=>{
    await db.query("SET LOCAL lock_timeout='750ms'");
    const event=await command(db,'SELECT claim_traced_event($1) AS result',[mode]);
    if (!event) return null;
    return consume(config.tracer,event.parent,()=>command(db,'SELECT settle_payment($1,$2,$3) AS result',
      [mode,event.id,JSON.stringify(newPasses(config.signing))]));
  });
}

export async function runPaymentBatch(pool,config,stripe,log) {
  let processed=0;
  for (const provider of [config.mode,'free']) {
    for (let i=0;i<20;i++) {
      const result=await settle(pool,config,provider);
      if (!result) break;
      processed++;
      log({event:'payment_event',provider,result});
    }
  }
  const job=await command(pool,'SELECT ticketing.payment_job($1) AS result',[config.mode]);
  if (!job) return processed;
  try {
    if (job.type==='refund') await refund(pool,job,config,stripe);
    else await checkout(pool,job,config,stripe);
    log({event:'payment_job',type:job.type});
  } catch {
    const terminal=job.checks>=10 || (job.type==='checkout' && !job.reference && !job.live);
    await pool.query('SELECT ticketing.defer_payment_job($1,$2,$3,$4)',[job.type,job.id,job.checks,terminal]);
    log({event:terminal?'payment_review':'payment_retry',type:job.type,attempt:job.checks});
  }
  return processed+1;
}
