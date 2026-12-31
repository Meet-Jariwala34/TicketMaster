import { writeFile, mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import nodemailer from 'nodemailer';
import { tracing } from '@ticketing/platform/telemetry/tracing.js';

const env=process.env;
const port=Number(env.PORT || 3000);
const origin=env.APP_ORIGIN || 'http://127.0.0.1:'+port;
const staging=env.NODE_ENV==='staging' && env.STAGE_CONTAINER==='1';
if (staging && (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || env.PAYMENT_MODE!=='local'))
  throw Error('Staging requires loopback and simulated payments');
const production=env.NODE_ENV==='production';
if (!env.DATABASE_URL) throw Error('Missing restricted DATABASE_URL. For local Docker, run npm run setup:local successfully before npm start.');
if (production && !origin.startsWith('https://')) throw Error('HTTPS origin required');
const telemetry=tracing(env);
const { createApp }=await import('./app.js');
const pool=new pg.Pool({connectionString:env.DATABASE_URL,max:staging?6:10,connectionTimeoutMillis:3000,
  idleTimeoutMillis:30000,statement_timeout:4000,query_timeout:5000});
pool.on('error',()=>console.error(JSON.stringify({event:'pool_error'})));
const {rows:[permissions]}=await pool.query(`SELECT
  has_table_privilege('ticketing.credentials','SELECT') AS privileged,
  has_function_privilege('ticketing.auth_lookup(text)','EXECUTE')
    AND coalesce(has_function_privilege(to_regprocedure('ticketing.discovery_rows(uuid[])'),'EXECUTE'),false)
    AND coalesce(has_function_privilege(to_regprocedure('ticketing.reserve_seats(uuid,uuid[],integer,text,bytea)'),'EXECUTE'),false)
    AND coalesce(has_function_privilege(to_regprocedure('ticketing.start_checkout(uuid,text,bytea)'),'EXECUTE'),false)
    AND coalesce(has_function_privilege(to_regprocedure('ticketing.begin_payment(uuid,text,text,bytea)'),'EXECUTE'),false)
    AND coalesce(has_function_privilege(to_regprocedure('ticketing.checkout_progress(uuid)'),'EXECUTE'),false)
    AND coalesce(has_function_privilege(to_regprocedure('ticketing.host_booking_amounts(uuid,uuid,uuid,int)'),'EXECUTE'),false)
    AND coalesce(has_function_privilege(to_regprocedure('ticketing.admission(uuid,uuid,bytea)'),'EXECUTE'),false)
    AND coalesce(has_function_privilege(to_regprocedure('ticketing.save_thumbnail(uuid,bigint,bytea)'),'EXECUTE'),false)
    AND coalesce(has_function_privilege(to_regprocedure('ticketing.staff_request(bytea,text,jsonb)'),'EXECUTE'),false)
    AND coalesce(has_function_privilege(to_regprocedure('ticketing.host_event_report(uuid,uuid)'),'EXECUTE'),false)
    AND coalesce(has_function_privilege(to_regprocedure('ticketing.admin_health(bytea)'),'EXECUTE'),false)
    AND coalesce(has_function_privilege(to_regprocedure('ticketing.preview_coupon(uuid,text)'),'EXECUTE'),false)
    AND coalesce(has_function_privilege(to_regprocedure('ticketing.start_checkout(uuid,text,bytea,text)'),'EXECUTE'),false)
    AND coalesce(has_function_privilege(to_regprocedure('ticketing.customer_change(text,jsonb,bytea)'),'EXECUTE'),false)
    AND coalesce(has_function_privilege(to_regprocedure('ticketing.publication_pending()'),'EXECUTE'),false) AS ready
  FROM pg_roles WHERE rolname=current_user AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)`);
if (!permissions?.ready || permissions.privileged) throw Error('Use a restricted runtime login and apply migrations and db:grant. Run npm run setup:design for local development.');

const demo=env.PORTFOLIO==='1';
function mailer() {
  if (demo) return async()=>{};
  if (env.SMTP_URL && env.MAIL_FROM) {
    const smtp=nodemailer.createTransport(env.SMTP_URL,{requireTLS:true});
    return (to,key,purpose)=>smtp.sendMail({from:env.MAIL_FROM,to,
      subject:purpose==='admin'?'TicketMaster staff verification':'TicketMaster password reset',
      text:(purpose==='admin'?'Your staff code expires in 5 minutes.':'Your one-time reset token expires in 15 minutes.')+'\n'+key});
  }
  if (production || env.LOCAL_RESET_MAILBOX!=='1' || !origin.startsWith('http://127.0.0.1:'))
    throw Error('Configure SMTP or explicitly enable the local development mailbox');
  return async (to,token,purpose)=>{
    await mkdir('.local-mail',{recursive:true,mode:0o700});
    await writeFile('.local-mail/'+(purpose==='admin'?'admin-':'')+randomUUID()+'.json',JSON.stringify({to,token}),{mode:0o600,flag:'wx'});
  };
}
const app=await createApp({pool,origin,secret:env.SESSION_SECRET,deliver:mailer(),localPreview:!production,searchEnv:env,paymentEnv:env,monitorEnv:env,telemetry});
// Only the gateway publishes a host port on the isolated staging network.
const host = staging||demo?'0.0.0.0':'127.0.0.1';
// Express 5 also invokes this callback when binding the socket fails.
const server = app.listen(port, host, error => {
  if (error) {
    const message = error.code === 'EADDRINUSE'
      ? 'Port already in use. Check the existing server or change PORT and APP_ORIGIN in .env.'
      : 'Could not start the HTTP listener. Check the port and local permissions.';
    console.error(JSON.stringify({event:'listen_failed', code:error.code, host, port, message}));
    process.exitCode = 1;
    app.locals.closeSearch();
    void Promise.all([pool.end(),telemetry.shutdown()]);
    return;
  }
  const boundPort = server.address().port;
  console.log(JSON.stringify({
    event:'listening', port:boundPort, pid:process.pid,
    readyUrl:'http://' + host + ':' + boundPort + '/health/ready'
  }));
});
server.requestTimeout=15000;
server.headersTimeout=10000;
server.setTimeout(30000,socket=>socket.destroy());
for(const signal of ['SIGTERM','SIGINT']) process.once(signal,()=>server.close(()=>{app.locals.closeSearch(); void Promise.all([pool.end(),telemetry.shutdown()]);}));
