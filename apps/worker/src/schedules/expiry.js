import { setTimeout as wait } from 'node:timers/promises';
import pg from 'pg';

if (!process.env.DATABASE_URL) throw Error('Missing restricted DATABASE_URL');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1,
  connectionTimeoutMillis:3000,statement_timeout:4000,lock_timeout:750});
const log=data=>console.log(JSON.stringify(data));
pool.on('error',()=>log({event:'expiry_pool_error'}));
let running=true;
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{running=false;});
const once=process.argv.includes('--once');
try {
  const {rows:[access]}=await pool.query(`SELECT
    has_function_privilege('ticketing.expire_booking_batch()','EXECUTE')
    AND NOT has_table_privilege('ticketing.performance_seats','UPDATE') AS restricted`);
  if (!access.restricted) throw Error('Expected restricted booking grants');
  log({event:'expiry_ready'});
  let failures=0;
  while (running) {
    try {
      const {rows:[{expired}]}=await pool.query('SELECT ticketing.expire_booking_batch() AS expired');
      failures=0;
      if (expired || once) log({event:'booking_expiry',expired});
      if (expired===100) continue;
      if (once) break;
      await wait(5000);
    } catch (error) {
      if (once) throw error;
      log({event:'expiry_retry',code:error.code});
      await wait(Math.min(30000,500*2**Math.min(++failures,6)));
    }
  }
} catch (error) {
  log({event:'expiry_failed',code:error.code || 'check_setup_and_grants'});
  process.exitCode=1;
} finally { await pool.end(); }
