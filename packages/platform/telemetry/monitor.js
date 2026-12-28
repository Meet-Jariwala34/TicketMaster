import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { SpanKind, SpanStatusCode, ROOT_CONTEXT } from '@opentelemetry/api';
import { Registry, Histogram, Gauge, Counter } from '@prometheus-io/client';
import { tracing, inRequest } from './tracing.js';

const capacity=4096;
const windowMs=300000;
const digest=value=>createHash('sha256').update(value).digest();
const round=n=>Math.round(n*100)/100;
const buckets=[.001,.0025,.005,.01,.025,.05,.075,.1,.25,.5,1,2.5,5,10,30];
const percentile=(sorted,p)=>sorted.length?round(sorted[Math.ceil(sorted.length*p)-1]):null;

export function summarize(samples) {
  const good=samples.filter(s=>s.status>=200 && s.status<300).map(s=>s.ms).sort((a,b)=>a-b);
  return {requests:samples.length,success:good.length,
    rejected:samples.filter(s=>s.status>=400 && s.status<500).length,
    failures:samples.filter(s=>s.status>=500).length,
    p50:percentile(good,.5),p95:percentile(good,.95),p99:percentile(good,.99)};
}

// Only Express templates and fixed mount prefixes can become labels.
function template(req) {
  const path=req.route?.path;
  if(typeof path!=='string') return 'unmatched';
  if(req.originalUrl.startsWith('/api/v1/me/favorites')) return '/me/favorites'+(path==='/'?'':path);
  if(req.originalUrl.startsWith('/api/v1/webhooks/')) return '/webhooks'+path;
  return path.startsWith('/api/v1/')?path.slice(7):path;
}

export function monitor({env={},pool,log,telemetry=tracing(env)}) {
  const token=env.METRICS_TOKEN;
  if(token && (!/^[A-Za-z0-9._~-]{32,256}$/.test(token) || token===env.SESSION_SECRET))
    throw Error('Use an independent METRICS_TOKEN of 32–256 URL-safe characters');
  const release=env.APP_RELEASE || 'local';
  if(!/^[a-zA-Z0-9_.-]{1,64}$/.test(release)) throw Error('Invalid APP_RELEASE');
  if(!['','true','false'].includes(env.HOST_REGISTRATION_ENABLED || '')) throw Error('Invalid HOST_REGISTRATION_ENABLED');
  const registration=env.HOST_REGISTRATION_ENABLED!=='false';
  const registry=new Registry();
  const metric=(Type,key,labelNames=[],options={})=>new Type({
    name:'ticketing_'+key,help:key.replaceAll('_',' '),registers:[registry],labelNames,...options
  });
  const duration=metric(Histogram,'http_duration_seconds',['method','route','status','cache'],{buckets});
  const inFlight=metric(Gauge,'requests_in_flight');
  const dbUp=metric(Gauge,'database_up');
  const poolWait=metric(Gauge,'pool_waiting');
  const queue=metric(Gauge,'queue_pending',['queue']);
  const age=metric(Gauge,'queue_oldest_seconds',['queue']);
  const heart=metric(Gauge,'worker_last_success_seconds',['service']);
  const lost=metric(Gauge,'dead_letters');
  const reviews=metric(Gauge,'payment_reviews');
  const browser=metric(Counter,'browser_errors_total',['surface']);
  const recent=new Array(capacity);
  const errors=[];
  let cursor=0,active=0;
  function incident(record) {
    errors.unshift({...record,at:new Date().toISOString()});
    if(errors.length>30) errors.pop();
  }
  // Never expose internal timings on production responses.
  const profiling=(env.NODE_ENV==='staging' && env.STAGE_CONTAINER==='1') ||
    (env.NODE_ENV==='test' && env.LOAD_PROFILE==='1');
  function middleware(req,res,next) {
    const start=performance.now();
    const method=['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'].includes(req.method)?req.method:'OTHER';
    const span=telemetry.tracer.startSpan('HTTP '+method,{kind:SpanKind.SERVER},ROOT_CONTEXT);
    req.id=randomUUID();
    const traceId=span.spanContext().traceId;
    req.traceId=traceId;
    res.set({'X-Request-Id':req.id,'X-Trace-Id':traceId,'Cache-Control':'no-store'});
    inFlight.set(++active);
    let done=false;
    function complete() {
      if(done) return;
      done=true;
      inFlight.set(--active);
      const route=template(req);
      const status=res.writableFinished?res.statusCode:499;
      const ms=performance.now()-start;
      const source=res.getHeader('X-Search-Cache');
      const cache=['hit','miss','bypass'].includes(source)?source:'none';
      span.updateName(method+' '+route);
      span.setAttributes({'http.route':route,'http.request.method':method,'http.response.status_code':status,
        'ticketing.request_id':req.id,'ticketing.cache':cache});
      if(status>=500 || status===499) span.setStatus({code:SpanStatusCode.ERROR});
      span.end();
      const record={requestId:req.id,traceId,method,route,status,cache,ms:round(ms),release};
      if(status>=500) incident({...record,code:res.locals.failure || 'SERVER_ERROR'});
      // Exclude static assets, health probes, polling and scrapes from business latency.
      if(req.originalUrl.startsWith('/api/v1/') && route!=='/admin/monitoring') {
        duration.observe({method,route,status:String(status),cache},ms/1000);
        recent[cursor++%capacity]={...record,ms,at:Date.now()};
      }
      log({event:'request',...record});
    }
    res.once('finish',complete);
    res.once('close',complete);
    let timings;
    if (profiling && req.originalUrl.startsWith('/api/v1/')) {
      timings=new Map();
      const send=res.send;
      res.send=function(body) {
        timings.set('app',performance.now()-start);
        res.set('Server-Timing',Array.from(timings,([name,ms])=>name+';dur='+round(ms)).join(', '));
        return send.call(this,body);
      };
    }
    inRequest(telemetry.tracer,span,next,timings);
  }

  function snapshot(health) {
    const now=Date.now();
    const samples=recent.filter(s=>s.at>=now-windowMs);
    const groups=new Map();
    for(const s of samples) {
      const key=s.method+' '+s.route+(s.cache==='none'?'':' · '+s.cache);
      if(!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(s);
    }
    const routes=Array.from(groups,([name,rows])=>({name,...summarize(rows)}))
      .sort((a,b)=>b.requests-a.requests);
    return {...health,asOf:new Date(now).toISOString(),windowMs,capacity,release,
      summary:summarize(samples),routes,errors:[...errors],active:Math.max(0,active-1),
      pool:{total:pool.totalCount,idle:pool.idleCount,waiting:pool.waitingCount},
      tracing:telemetry.exporting,registration};
  }

  async function scrape(req,res) {
    if(!token) return res.sendStatus(404);
    if(!timingSafeEqual(digest(req.get('authorization')||''),digest('Bearer '+token)))
      return res.set('WWW-Authenticate','Bearer').sendStatus(401);
    poolWait.set(pool.waitingCount||0);
    try {
      const {rows:[{health}]}=await pool.query('SELECT ticketing.service_health() AS health');
      for(const [key,value] of Object.entries(health.queues)) {
        queue.set({queue:key},value.pending);
        age.set({queue:key},value.age);
      }
      for(const service of ['payments','search'])
        heart.set({service},health.workers[service] ?? -1);
      reviews.set(health.reviews);
      lost.set(health.deadLetters);
      dbUp.set(1);
    } catch {
      dbUp.set(0);
      for(const gauge of [heart,queue,age,reviews,lost]) gauge.reset();
    }
    res.type(registry.contentType).send(await registry.metrics());
  }

  function reportBrowser(surface,req) {
    browser.inc({surface});
    const record={surface,traceId:req.traceId,requestId:req.id,code:'RENDER_FAILED',release};
    incident(record);
    log({event:'browser_error',...record});
  }
  return {middleware,registration,snapshot,scrape,reportBrowser,shutdown:telemetry.shutdown};
}
