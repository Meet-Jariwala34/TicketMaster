import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {writeReport} from './report.js';

const eventId='00000000-0000-4000-8000-000000000060';
const search='/events?q=echo+harbor';
const round=value=>Number(value.toFixed(2));
const sequence=n=>Array.from({length:n},(_,i)=>i);

export async function exercise({origin,targets=[origin],release,replicas,confirm=false}) {
  // Targets come from the test fixture or the isolated Compose project.
  for (const url of [origin,...targets]) assert.match(url,/^http:\/\/127\.0\.0\.1:\d+$/);
  const rows=[],traffic={},sources={};
  let serial=0,active;
  function session() {
    const jar=new Map();
    let csrf='';
    return async (path,{method='GET',body,key,status=200}={})=>{
      const index=serial++%targets.length;
      const started=performance.now();
      const res=await fetch(targets[index]+'/api/v1'+path,{method,redirect:'error',
        signal:AbortSignal.timeout(8000),headers:{origin,'content-type':'application/json',
          cookie:[...jar].map(([name,value])=>name+'='+value).join('; '),
          'x-csrf-token':csrf,...(key && {'idempotency-key':key})},body:JSON.stringify(body)});
      const response=await res.json();
      const elapsed=performance.now()-started;
      const pool=res.headers.get('x-stage-pool');
      const replica=res.headers.get('x-stage-replica');
      if(release) {
        assert.equal(res.headers.get('x-stage-release'),release);
        assert.equal(pool,path.startsWith('/events') || path.startsWith('/performances/')?'catalog':'transactions');
        assert.match(replica,/^(browse|booking)[1-4]$/);
      }
      const server=release?replica:'api'+(index+1);
      traffic[server]=(traffic[server]||0)+1;
      assert.ok([status].flat().includes(res.status),method+' '+path.split('/')[1]+' '+res.status+' '+(response.error||''));
      if(active) {
        if(res.status===409) active.conflicts++;
        else {
          const header=res.headers.get('server-timing');
          assert.ok(header,'Rebuild staging with npm run stage:up for Phase 11 timings');
          const timings=Object.fromEntries(header.split(', ').map(metric=>{
            const [key,duration]=metric.split(';dur=');
            return [key,Number(duration)];
          }));
          assert.ok(Number.isFinite(timings.app));
          active.times.push({elapsed,timings,server,cache:response.cache,requestId:res.headers.get('x-request-id')});
        }
        if(path===search) {
          const source=response.source+'/'+response.cache;
          sources[source]=(sources[source]||0)+1;
        }
      }
      for(const header of res.headers.getSetCookie()) {
        const [name,value]=header.split(';')[0].split('=');
        jar.set(name,value);
      }
      if(response.csrfToken) csrf=response.csrfToken;
      return response;
    };
  }
  const post=(send,path,body,status=201,key=randomUUID())=>send(path,{method:'POST',body,key,status});
  const guest=session();
  let page;
  for(let i=0;i<30;i++) {
    page=await guest(search);
    if(page.items.some(e=>e.id===eventId) && (!release || page.cache==='hit')) break;
    await wait(500);
  }
  if(release) assert.equal(page.cache,'hit','Check the staging search worker, Elasticsearch and Redis');
  const show=page.items.find(e=>e.id===eventId);
  assert.ok(show,'Echo Harbor must have an upcoming performance');
  const performanceId=show.performanceId;
  const seatsUrl='/performances/'+performanceId+'/seats?limit=100';
  const inventory=await guest(seatsUrl);
  const seats=inventory.items.filter(s=>s.available).map(s=>s.id);
  const count=6;
  assert.ok(seats.length>=count,'At least six available seats are needed');
  const users=[];
  for(let i=0;i<count;i++) {
    const send=session();
    const login={email:'load-'+randomUUID()+'@example.test',password:randomUUID()};
    await send('/csrf');
    await post(send,'/users',{...login,name:'Stage buyer '+(i+1)});
    await post(send,'/sessions',login,200);
    users.push(send);
  }

  async function measure(label,parallel,iterations,target,budget,fn) {
    active={times:[],conflicts:0};
    const start=performance.now();
    await Promise.all(sequence(parallel).map(async i=>{
      for(let n=0;n<iterations;n++) await fn(i,n);
    }));
    const seconds=(performance.now()-start)/1000;
    const {times,conflicts}=active;
    active=null;
    times.sort((a,b)=>a.elapsed-b.elapsed);
    assert.equal(times.length+conflicts,parallel*iterations);
    const sample=rank=>times[Math.ceil(times.length*rank)-1];
    const p=rank=>round(sample(rank).elapsed);
    const {elapsed,...p95Sample}=sample(.95);
    rows.push({label,parallel,success:times.length,conflicts,p50:p(.5),p95:p(.95),p99:p(.99),
      successfulRps:round(times.length/seconds),target,budget,p95Sample});
  }
  for(const width of [1,4,8]) await measure('Event search',width,16,10,150,async()=>{
    assert.ok((await guest(search)).items.some(e=>e.id===eventId));
  });
  await measure('Seat map',6,8,10,200,async()=>assert.equal((await guest(seatsUrl)).items.length,inventory.items.length));
  const hold=(send,id,status=201)=>post(send,'/holds',{performanceId,
    expectedPriceVersion:inventory.priceVersion,seatIds:[id]},status);
  const releaseSeat=(send,id)=>send('/holds/'+id,{method:'DELETE'});
  // Every contender has a separate buyer, cookie jar, nonce and idempotency key.
  for(let n=1;n<=5;n++) {
    const won=[];
    await measure('Seat race '+n,count,1,100,300,async i=>{
      const result=await hold(users[i],seats[0],[201,409]);
      if(result.error) assert.equal(result.error,'SEAT_UNAVAILABLE');
      else won.push({send:users[i],id:result.id});
    });
    assert.equal(won.length,1,'Exactly one reservation must succeed');
    assert.equal((await guest(seatsUrl)).items.find(s=>s.id===seats[0]).available,false);
    await releaseSeat(won[0].send,won[0].id);
  }

  let replays=0;
  for(let n=1;n<=3;n++) {
    const held=[],orders=[],keys=users.map(()=>randomUUID());
    await measure('Independent holds '+n,count,1,100,300,async i=>{held[i]=await hold(users[i],seats[i]);});
    await measure('Checkout '+n,count,1,100,500,async i=>{
      orders[i]=await post(users[i],'/orders',{holdId:held[i].id},201,keys[i]);
    });
    await Promise.all(users.map(async(send,i)=>{
      const replay=await post(send,'/orders',{holdId:held[i].id},201,keys[i]);
      assert.deepEqual(replay,orders[i]);
      replays++;
      await releaseSeat(send,held[i].id);
    }));
  }
  const final=await guest(seatsUrl);
  assert.ok(seats.slice(0,count).every(id=>final.items.some(s=>s.id===id && s.available)));
  if(confirm) {
    assert.ok(release,'Payment drill requires the staging gateway');
    const send=users[0],held=await hold(send,seats[0]);
    const order=await post(send,'/orders',{holdId:held.id});
    const path='/orders/'+order.id+'/payment';
    assert.equal((await send(path)).mode,'local');
    const attempt=await post(send,path,{});
    assert.equal(attempt.amountMinor,order.totalMinor);
    const data={attemptId:attempt.id,outcome:'captured'};
    await post(send,path+'/simulate',data,202);
    assert.equal((await post(send,path+'/simulate',data,202)).accepted,false);
    for(let i=0;i<30 && (await send(path)).orderStatus!=='confirmed';i++) await wait(500);
    const result=await send('/orders/'+order.id+'/tickets');
    assert.equal(result.items.length,1);
    assert.equal(result.items[0].status,'valid');
  }
  if(release) {
    for(const pool of ['browse','booking'])
      assert.equal(Object.keys(traffic).filter(k=>k.startsWith(pool)).length,replicas[pool],pool+' distribution');
  } else assert.equal(Object.keys(traffic).length,targets.length);
  const report={at:new Date().toISOString(),release:release || 'local',traffic,sources,rows,replays,
    races:5,conflicts:rows.reduce((n,r)=>n+r.conflicts,0),tickets:confirm?1:0};
  await writeReport(report);
  console.table(rows);
  console.log(JSON.stringify({traffic,sources,replays,tickets:report.tickets}));
  return report;
}
