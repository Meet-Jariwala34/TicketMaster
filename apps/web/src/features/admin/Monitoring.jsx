import {Skeleton} from '../../app/Skeleton';
import React, {useEffect,useState} from 'react';
import {Activity, Timer, ShieldAlert, ServerCrash, RefreshCw, Pause, Play} from 'lucide-react';
import {api} from '../seat-picker/api';

const delay=value=>value==null?'—':value+' ms';
const age=value=>value==null?'No heartbeat':value<60?value+'s':Math.floor(value/60)+'m '+value%60+'s';
const time=value=>new Date(value).toLocaleTimeString();

export default function Monitoring({fail}) {
  const [data,show]=useState(null);
  const [live,watch]=useState(true);
  const [revision,refresh]=useState(0);
  const [error,message]=useState('');
  const [filter,search]=useState('');
  useEffect(()=>{
    let timer;
    const controller=new AbortController();
    async function load() {
      try {
        const result=await api('/admin/monitoring',{signal:controller.signal});
        if(controller.signal.aborted) return;
        show(result);message('');
      } catch(e) {
        if(controller.signal.aborted) return;
        if([401,403].includes(e.status)) {show(null);fail(e);return;}
        message('Update failed. Any figures shown are from the last successful check.');
      }
      if(live) timer=setTimeout(load,10000);
    }
    load();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[revision,live]);
  const routes=data?.routes.filter(row=>row.name.toLowerCase().includes(filter.trim().toLowerCase()));
  return <div className="signals">
    <div className="row heading">
      <div><span className="local">API instance · {data?.release || '…'}</span><h1>Service health</h1></div>
      <div className="flex gap-2">
        <button className="secondary" onClick={()=>watch(!live)}>{live?<Pause size={15}/>:<Play size={15}/>}{live?'Pause updates':'Resume'}</button>
        <button className="primary" onClick={()=>refresh(n=>n+1)}><RefreshCw size={16}/>Refresh</button>
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <Skeleton label="Reading service health"/>}
    {data && <>
      <p>Updated {time(data.asOf)} · {live?'Every 10 seconds':'Paused'} · Last 5 minutes, up to {data.capacity.toLocaleString()} API requests</p>
      <div className="metrics">
        {[[Activity,'Requests',data.summary.requests],[Timer,'p95 · successful',delay(data.summary.p95)],
          [ShieldAlert,'4xx responses',data.summary.rejected],[ServerCrash,'Server errors',data.summary.failures]].map(([Icon,label,value])=>
          <article className="panel" key={label}><div className="row">{label}<Icon size={19}/></div><strong>{value}</strong></article>)}
      </div>
      <div className="breakdown">
        <section className="panel">
          <h2>Background work</h2>
          {Object.entries(data.queues).map(([key,q])=><div key={key} className="signal-line row">
            <div><b>{key}</b><small>{q.pending?'Oldest item · '+age(q.age):'Queue empty'}</small></div>
            <span className="staff-tag" data-warn={q.age>=60}>{q.pending} pending</span>
          </div>)}
          <div className="row signal-line"><b>Payment reviews</b><strong>{data.reviews}</strong></div>
          <div className="row signal-line"><b>Dead letters</b><strong>{data.deadLetters}</strong></div>
        </section>
        <section className="panel">
          <h2>Workers & connections</h2>
          {['payments','search'].map(key=>{
            const seconds=data.workers[key];
            return <div className="row signal-line" key={key}><b>{key} worker</b>
              <span className="staff-tag" data-warn={seconds>45}>{age(seconds)}{seconds!=null?' ago':''}</span></div>;
          })}
          <div className="row signal-line"><b>PostgreSQL</b><span>{data.pool.idle} idle / {data.pool.total} open</span></div>
          <div className="row signal-line"><b>Waiting for DB</b>{data.pool.waiting}</div>
          <div className="row signal-line"><b>Trace export</b>{data.tracing?'Enabled':'Off'}</div>
          <div className="row signal-line"><b>New host registration</b>{data.registration?'Open':'Paused'}</div>
        </section>
      </div>
      <section className="panel">
        <div className="row"><h2>Route latency</h2>
          <input type="search" aria-label="Filter routes" placeholder="Filter routes" value={filter} onChange={e=>search(e.target.value)}/></div>
        <p>Percentiles include successful responses only. A dash means there were no successes.</p>
        {!routes.length?<p className="quiet">No matching traffic in this window.</p>:
          <div className="signal-scroll" tabIndex={0} role="region" aria-label="Request latencies">
            <table><thead><tr>{['Method and route','Calls','2xx','4xx','5xx','p50','p95','p99'].map(h=><th key={h}>{h}</th>)}</tr></thead>
              <tbody>{routes.map(row=><tr key={row.name}><th>{row.name}</th><td data-label="Calls">{row.requests}</td><td data-label="2xx">{row.success}</td>
                <td data-label="4xx">{row.rejected}</td><td data-label="5xx">{row.failures}</td><td data-label="p50">{delay(row.p50)}</td><td data-label="p95">{delay(row.p95)}</td><td data-label="p99">{delay(row.p99)}</td></tr>)}</tbody>
            </table>
          </div>}
      </section>
      <section className="panel">
        <h2>Recent incidents</h2><p>Latest 30 server and browser failures since startup. Search logs by trace ID.</p>
        {data.errors.length?data.errors.map(e=><div className="signal-line" key={e.requestId}>
          <div className="row"><strong>{e.code} · {e.surface || e.route}</strong><small>{time(e.at)}</small></div>
          <code>{e.traceId}</code></div>):<p>No incidents recorded.</p>}
      </section>
    </>}
  </div>;
}
