import { heartbeat } from '@ticketing/platform/telemetry/heartbeat.js';
import { tracing } from '@ticketing/platform/telemetry/tracing.js';
import pg from 'pg';
import { setTimeout as wait } from 'node:timers/promises';
import { configuration } from '@ticketing/payments';
import { runPaymentBatch, stripeClient } from '@ticketing/payments/worker.js';

const env=process.env;
const config=configuration(env,env.APP_ORIGIN,true);
if (!env.PAYMENT_DATABASE_URL) throw Error('Missing PAYMENT_DATABASE_URL. Run npm run setup:payments.');
const telemetry=tracing(env,'ticketing-payments');
config.tracer=telemetry.tracer;
const stripe=config.mode==='stripe' ? stripeClient(env) : null;
const pool=new pg.Pool({connectionString:env.PAYMENT_DATABASE_URL,max:3,
  statement_timeout:5000,lock_timeout:750,connectionTimeoutMillis:3000});
const log=entry=>console.log(JSON.stringify(entry));
pool.on('error',()=>log({event:'payment_pool_error'}));
const beat=heartbeat(pool,'payments',log);
let running=true;
for (const signal of ['SIGTERM','SIGINT']) process.once(signal,()=>{running=false;});
const once=process.argv.includes('--once');
try {
  const {rows:[access]}=await pool.query(`SELECT
    has_function_privilege('ticketing.settle_payment(text,text,jsonb)','EXECUTE')
    AND NOT has_function_privilege('ticketing.begin_payment(uuid,text,text,bytea)','EXECUTE')
    AND NOT has_table_privilege('ticketing.payment_attempts','UPDATE') AS restricted`);
  if (!access.restricted) throw Error('Use a restricted payment worker');
  let ready=false,processed=0;
  let sweep=0,failures=0;
  while (running) {
    try {
      if (Date.now()>=sweep) {
        const {rows:[{expired}]}=await pool.query('SELECT ticketing.expire_booking_batch() AS expired');
        await pool.query('SELECT ticketing.purge_payment_keys()');
        if (expired) log({event:'booking_expiry',expired});
        sweep=expired===100 ? 0 : Date.now()+5000;
      }
      const count=await runPaymentBatch(pool,config,stripe,log);
      await beat();
      processed+=count;
      if (!ready) {
        ready=true;
        log({event:'payments_ready',mode:config.mode});
      }
      failures=0;
      if (count || !sweep) continue;
      if (once) {
        log({event:'payments_drained',processed});
        break;
      }
      await wait(750);
    } catch (error) {
      if (once) throw error;
      log({event:'payment_worker_retry',code:error.code});
      await wait(Math.min(15000,250*2**Math.min(++failures,6)));
    }
  }
} catch (error) {
  log({event:'payment_worker_failed',code:error.code || 'check_setup_and_grants'});
  process.exitCode=1;
} finally {await Promise.all([pool.end(),telemetry.shutdown()]);}
