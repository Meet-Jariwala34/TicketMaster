import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {monitor,summarize} from '../../packages/platform/telemetry/monitor.js';
import {tracing,serviceUrl} from '../../packages/platform/telemetry/tracing.js';
import {watcher} from '../../infra/monitoring/watch.js';

test('Phase 9 percentiles never reward fast rejections',()=>{
  const samples=Array.from({length:100},(_,i)=>({ms:i+1,status:201}));
  samples.push({ms:0,status:409},{ms:9,status:503});
  assert.deepEqual(summarize(samples),{requests:102,success:100,rejected:1,failures:1,p50:50,p95:95,p99:99});
  assert.equal(summarize([{ms:0,status:403}]).p95,null);
});

test('Phase 9 unsafe monitoring configuration fails closed',()=>{
  for(const raw of ['http://example.test','https://user:password@example.test','file:///local'])
    assert.throws(()=>serviceUrl(raw));
  assert.throws(()=>tracing({OTEL_SAMPLE_RATE:'2'}));
  for(const env of [{METRICS_TOKEN:'short'},{HOST_REGISTRATION_ENABLED:'maybe'}])
    assert.throws(()=>monitor({env}));
});

test('Phase 9 probe debounces failures, retries delivery and announces recovery once',async t=>{
  const deliveries=[],logs=[];
  let ready=false;
  const server=createServer((req,res)=>{
    if(req.url==='/health/ready') {
      res.statusCode=ready?200:503;
      return res.end(JSON.stringify({status:ready?'ready':'down'}));
    }
    let data='';
    req.on('data',s=>data+=s).on('end',()=>{
      deliveries.push(JSON.parse(data).event);
      res.writeHead(deliveries.length===1?503:204).end();
    });
  }).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port;
  const check=watcher({MONITOR_ORIGIN:url,ALERT_WEBHOOK_URL:url+'/private-key'},e=>logs.push(e));
  await check();await check();
  assert.deepEqual(deliveries,[]);
  await check();await check();await check();
  ready=true;
  await check();await check();
  assert.deepEqual(deliveries,['unavailable','unavailable','recovered']);
  assert.ok(!JSON.stringify(logs).includes('private-key'));
});

test('Phase 9 OTLP exporter flushes a batch to a local collector',async t=>{
  const bodies=[];
  const server=createServer((req,res)=>{
    const chunks=[];
    req.on('data',data=>chunks.push(data)).on('end',()=>{
      bodies.push({url:req.url,body:Buffer.concat(chunks).toString()});
      res.writeHead(200,{'Content-Type':'application/json'}).end('{}');
    });
  }).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const ctx=tracing({OTEL_EXPORTER_OTLP_ENDPOINT:'http://127.0.0.1:'+server.address().port,OTEL_SAMPLE_RATE:'1'});
  ctx.tracer.startSpan('test.batch').end();
  await ctx.shutdown();
  assert.equal(bodies[0]?.url,'/v1/traces');
  assert.match(bodies[0].body,/test.batch/);
});
