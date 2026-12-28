import pg from 'pg';

const env=process.env;
if (!env.DATABASE_URL || ['staging','production'].includes(env.NODE_ENV))
  throw Error('Use the local development .env with DATABASE_URL.');
let db;
try {
  const api=new URL(env.DATABASE_URL);
  const worker=env.PAYMENT_DATABASE_URL && new URL(env.PAYMENT_DATABASE_URL);
  db=new pg.Client({connectionString:env.DATABASE_URL,connectionTimeoutMillis:3000,statement_timeout:3000});
  await db.connect();
  const {rows:[{health}]}=await db.query('SELECT ticketing.service_health() AS health');
  console.log(JSON.stringify({
    mode:env.PAYMENT_MODE || 'disabled',
    sameDatabase:!!worker && api.host===worker.host && api.pathname===worker.pathname,
    lastWorkerSuccessSecondsAgo:health.workers.payments ?? null,
    waitingPayments:health.queues.payments.pending,
    oldestPaymentSeconds:health.queues.payments.age,
    waitingRefunds:health.queues.refunds.pending,
    needsReview:health.reviews
  },null,2));
} catch(error) {
  console.error(JSON.stringify({event:'payment_status_failed',code:error.code || 'check_setup'}));
  process.exitCode=1;
} finally {await db?.end();}
