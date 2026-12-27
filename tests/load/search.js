// Loopback only. This smoke benchmark never sends production traffic.
import { performance } from 'node:perf_hooks';

const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port<1 || port>65535) throw Error('Invalid PORT');
const url = 'http://127.0.0.1:'+port+'/api/v1/events?sort=trending&limit=6';
const times = [];
const sources = {};
async function request(measure) {
  const start = performance.now();
  const response = await fetch(url,{signal:AbortSignal.timeout(5000)});
  const data = await response.json();
  if (!response.ok) throw Error('HTTP '+response.status+' '+data.error);
  if (!data.items.length) throw Error('Load the discovery fixtures first');
  if (!measure) return;
  times.push(performance.now()-start);
  const path = data.source+'/'+data.cache;
  sources[path]=(sources[path] || 0)+1;
}
for (let i=0;i<5;i++) await request(false);
const start=performance.now();
for (let i=0;i<100;i++) await request(true);
const duration=performance.now()-start;
times.sort((a,b)=>a-b);
const percentile = p=>Number(times[Math.ceil(times.length*p)-1].toFixed(2));
console.log(JSON.stringify({requests:times.length,concurrency:1,sources,
  p50ms:percentile(.5),p95ms:percentile(.95),p99ms:percentile(.99),
  requestsPerSecond:Number((times.length*1000/duration).toFixed(1))},null,2));
