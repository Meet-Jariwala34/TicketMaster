import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {SimpleSpanProcessor,InMemorySpanExporter} from '@opentelemetry/sdk-trace';
import {tracing} from '../../packages/platform/telemetry/tracing.js';
import {createApp} from '../../apps/api/src/app.js';
import {client} from './client.js';

export async function checkMonitoring(t,db,role,url) {
  const server=createServer().listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const pool=new pg.Pool({connectionString:url,options:'-c role='+role,max:4});
  const logs=[],exporter=new InMemorySpanExporter();
  const telemetry=tracing({OTEL_SAMPLE_RATE:'1'},'test',new SimpleSpanProcessor({exporter}));
  const token=randomUUID();
  const login={email:'ops9@example.test',password:randomUUID()};
  const env={baseUrl:origin,...login};
  const app=await createApp({pool,origin,secret:randomUUID(),localPreview:true,telemetry,
    monitorEnv:{METRICS_TOKEN:token,APP_RELEASE:'phase-9',HOST_REGISTRATION_ENABLED:'false'},
    deliver:async(to,code)=>{assert.equal(to,login.email);env.code=code;},log:e=>logs.push(e)});
  server.on('request',app);
  t.after(async()=>{
    server.close();
    app.locals.closeSearch();
    await telemetry.shutdown();
    await pool.end();
  });
  const scrape=()=>fetch(origin+'/metrics',{headers:{authorization:'Bearer '+token}});
  const buyer=client(server,origin);
  await buyer.send('GET','/csrf',200);
  const {id}=await buyer.send('POST','/users',201,{...login,name:'Operations'});
  await buyer.send('POST','/sessions',200,login);
  await buyer.send('GET','/admin/monitoring',403);
  await buyer.send('POST','/telemetry/frontend',403,{surface:'admin'},{'x-csrf-token':'wrong'});
  const paused=await buyer.send('POST','/hosts',503,{name:'Demo',kind:'organization'});
  assert.equal(paused.error,'REGISTRATION_PAUSED');
  await db.query("INSERT INTO user_roles VALUES($1,'admin')",[id]);

  await t.test('API can read aggregates but cannot write worker health or access raw rows',async()=>{
    for(const sql of ['SELECT ticketing.payment_heartbeat()','SELECT ticketing.search_heartbeat()',
      'SELECT * FROM ticketing.worker_heartbeats'])
      await assert.rejects(pool.query(sql),{code:'42501'});
    await db.query('SELECT payment_heartbeat()');
    assert.equal((await fetch(origin+'/metrics')).status,401);
    const metrics=await scrape();
    assert.equal(metrics.status,200);
    assert.match(await metrics.text(),/ticketing_database_up 1/);
  });

  await t.test('readiness and scrape recover after a simulated database outage',async()=>{
    const query=pool.query;
    pool.query=async()=>{throw Error('private-detail');};
    try {
      assert.equal((await fetch(origin+'/health/live')).status,200);
      const ready=await fetch(origin+'/health/ready');
      assert.equal(ready.status,503);
      assert.doesNotMatch(await ready.text(),/private-detail/);
      assert.match(await (await scrape()).text(),/ticketing_database_up 0/);
    } finally {pool.query=query;}
    assert.equal((await fetch(origin+'/health/ready')).status,200);
    assert.match(await (await scrape()).text(),/ticketing_database_up 1/);
  });

  const marker=randomUUID();
  const event=await fetch(origin+'/api/v1/events/'+marker,{headers:{traceparent:'00-'+'a'.repeat(32)+'-'+'b'.repeat(16)+'-01'}});
  assert.equal(event.status,404);
  const traceId=event.headers.get('x-trace-id');
  assert.match(traceId,/^[0-9a-f]{32}$/);
  assert.notEqual(traceId,'a'.repeat(32));
  assert.equal(event.headers.get('x-request-id'),(await event.json()).requestId);
  await buyer.send('GET','/events?q=privatequery',200);

  await t.test('replay the Phase 9 Thunder Client collection and audit exported fields',async()=>{
    const {requests}=JSON.parse(await readFile(new URL('../thunder/phase9-collection.json',import.meta.url)));
    const expand=s=>s.replace(/\{\{(\w+)\}\}/g,(_,key)=>env[key]);
    const staff=client(server,origin);
    let report;
    for(const item of requests) {
      const {pathname,search}=new URL(expand(item.url));
      const status=Number(item.tests[0].value);
      if(pathname.startsWith('/health/')) {
        assert.equal((await fetch(origin+pathname)).status,status);
        continue;
      }
      const headers=Object.fromEntries(item.headers.map(h=>[h.name.toLowerCase(),expand(h.value)]));
      if(item.method!=='GET') assert.equal(headers['x-csrf-token'],staff.csrf);
      const response=await staff.send(item.method,pathname.slice('/api/v1'.length)+search,status,
        item.body?JSON.parse(expand(item.body.raw)):undefined,headers);
      if(response.csrfToken) env.csrfToken=response.csrfToken;
      if(pathname.endsWith('/monitoring') && status===403) assert.equal(response.error,'STEP_UP_REQUIRED');
      if(pathname.endsWith('/monitoring') && status===200) report=response;
    }
    assert.equal(report.release,'phase-9');
    assert.equal(report.registration,false);
    assert.ok(report.workers.payments>=0);
    assert.ok(report.queues.search.pending>=0);
    assert.ok(report.errors.some(e=>e.surface==='host' && e.code==='RENDER_FAILED'));
    assert.ok(report.errors.some(e=>e.route==='/health/ready' && e.status===503));
    assert.ok(report.routes.some(r=>r.name==='GET /events/:eventId' && r.p95===null));
    assert.ok(report.routes.some(r=>r.name==='GET /events' && r.rejected>0));
    assert.ok(!report.routes.some(r=>r.name.includes('/monitoring')));
    const metrics=await (await scrape()).text();
    assert.match(metrics,/ticketing_http_duration_seconds_bucket/);
    assert.match(metrics,/ticketing_browser_errors_total\{surface="host"\} 1/);
    const spans=exporter.getFinishedSpans();
    assert.ok(spans.some(s=>s.spanContext().traceId===traceId && s.name==='GET /events/:eventId'));
    assert.ok(spans.some(s=>s.name==='discovery.search'));
    const output=JSON.stringify([metrics,logs,report,spans.map(s=>[s.name,s.attributes])]);
    for(const raw of [token,marker,login.email,login.password,env.csrfToken,'privatequery','private-detail'])
      assert.ok(!output.includes(raw),'Sensitive value in telemetry');
  });

  if(process.env.MONITOR_BROWSER==='1') {
    const {review}=await import('../e2e/monitoring.cjs');
    await review({origin,login,code:()=>env.code});
  }
  await t.test('browser report limit counts invalid payloads and blocks excess reports',async()=>{
    // The collection already submitted two reports. The forged CSRF request stopped earlier.
    for(let i=0;i<13;i++) await buyer.send('POST','/telemetry/frontend',204,{surface:'booking'});
    await buyer.send('POST','/telemetry/frontend',429,{surface:'host'});
  });

  await t.test('production requires forwarded HTTPS and metrics default to disabled',async()=>{
    const prod=await createApp({pool,origin:'https://example.test',secret:randomUUID(),
      monitorEnv:{NODE_ENV:'production'},log:()=>{}});
    const listener=prod.listen(0,'127.0.0.1');
    await once(listener,'listening');
    const get=(path,headers)=>fetch('http://127.0.0.1:'+listener.address().port+path,{headers});
    try {
      assert.equal((await get('/api/v1/csrf')).status,403);
      assert.equal((await get('/health/live')).status,200);
      const headers={'x-forwarded-proto':'https'};
      assert.equal((await get('/metrics',headers)).status,404);
      assert.match((await get('/api/v1/csrf',headers)).headers.get('set-cookie'),/Secure/);
    } finally {
      listener.close();
      prod.locals.closeSearch();
      await prod.locals.operations.shutdown();
    }
  });
}
