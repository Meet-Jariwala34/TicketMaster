import { heartbeat } from '@ticketing/platform/telemetry/heartbeat.js';
import pg from 'pg';
import { setTimeout as wait } from 'node:timers/promises';
import { searchWorker } from './jobs/search.js';

const env = process.env;
if (!env.SEARCH_DATABASE_URL) throw Error('Run npm run setup:discovery or configure SEARCH_DATABASE_URL');
const pool = new pg.Pool({connectionString:env.SEARCH_DATABASE_URL,max:2,statement_timeout:7000,connectionTimeoutMillis:3000});
const log = data => console.log(JSON.stringify(data));
pool.on('error',()=>log({event:'worker_pool_error'}));
const worker = searchWorker(pool,env,log);
const beat=heartbeat(pool,'search',log);
let running = true;
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{running=false;});
try {
  const {rows:[access]} = await pool.query(`SELECT
    has_function_privilege('ticketing.claim_search_jobs(int)','EXECUTE')
    AND NOT has_table_privilege('ticketing.credentials','SELECT')
    AND NOT has_table_privilege('ticketing.outbox','UPDATE') AS restricted`);
  if (!access.restricted) throw Error('Use restricted search worker grants');
  await worker.ensure();
  const once = process.argv.includes('--once');
  if (process.argv.includes('--reindex')) await worker.rebuild();
  let reconcileAt = Date.now()+3600000;
  log({event:'search_ready'});
  while (running) {
    try {
      if (Date.now()>=reconcileAt) {
        reconcileAt = Date.now()+3600000;
        await worker.rebuild();
      }
      const count=await worker.drain();
      await beat();
      if (count) continue;
      if (once) break;
      await wait(1000);
    } catch (error) {
      if (once) throw error;
      log({event:'search_worker_retry',code:error.code || error.status || 'dependency'});
      await wait(2000);
    }
  }
} catch (error) {
  log({event:'search_worker_failed',code:error.code || error.status || 'check_services_and_grants'});
  process.exitCode=1;
} finally {
  worker.close();
  await pool.end();
}
