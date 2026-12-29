import React, {useState} from 'react';
import {CalendarCheck, Landmark, NotebookPen, ArrowRight, Plus, Wallet, ShieldCheck, CircleDashed} from 'lucide-react';
import {amount, fields, today, Loading, useData, useStudio, Heading} from './shared';
import {EventLink} from './Events';

function Metric({label,value,icon:Icon}) {
  return <div className="hs-box hs-metric">
    <div className="hs-line">{label}<Icon/></div><strong>{value}</strong>
  </div>;
}
function useSales(filters) {
  const {finance,base}=useStudio();
  return useData(finance?base+'/sales?'+new URLSearchParams(filters):null);
}

export function Overview() {
  const {host,finance,edit,base}=useStudio();
  const summary=useData(base+'/overview');
  const events=useData(base+'/events?limit=5');
  const [currency,set]=useState('INR');
  const sales=useSales({from:today(-13),to:today(),currency});
  const verified=host.status==='verified';
  return <>
    <Heading title="Overview">{edit && <a href="#new" className="hs-primary"><Plus/>Create event</a>}</Heading>
    {!verified && <div className="hs-info"><strong>Verification pending</strong>
      <p>You can prepare shows while an administrator reviews your organization. Refresh after approval to publish.</p>
      <small>Host ID · {host.id}</small></div>}
    {summary ? <div className="hs-metrics">
      <Metric label="Published events" value={summary.published} icon={CalendarCheck}/>
      <Metric label="Drafts" value={summary.drafts} icon={NotebookPen}/>
      <Metric label="Venues" value={summary.venues} icon={Landmark}/>
      {finance && <Metric label="14-day earnings" value={sales?amount(currency,sales.totals.hostNet):'—'} icon={Wallet}/>}
    </div>:<Loading failed={summary===null}/>}
    <div className="hs-split">
      {finance && <section className="hs-box hs-chart">
        <div className="hs-line"><h2>Ticket sales</h2><select aria-label="Overview currency" value={currency} onChange={e=>set(e.target.value)}>
          {Intl.supportedValuesOf('currency').map(c=><option key={c}>{c}</option>)}</select></div>
        <p>Daily ticket value · Last 14 days, UTC</p>
        {sales?<Bars data={sales}/>:<Loading failed={sales===null}/>}
      </section>}
      <section className="hs-box hs-steps">
        <h2>Publishing checklist</h2>
        {[[true,'Create a host profile','settings'],[summary?.venues,'Set up a venue','venues'],
          [summary?.drafts||summary?.published,'Prepare an event','events'],[verified,'Verify organization','settings'],
          [summary?.published,'Publish a show','events']].map(([done,label,to])=>
          <a key={label} href={'#'+to}>{done?<ShieldCheck aria-label="Complete"/>:<CircleDashed aria-label="Pending"/>}{label}</a>)}
      </section>
    </div>
    <section className="hs-box">
      <div className="hs-line"><h2>Your events</h2><a href="#events">View all <ArrowRight/></a></div>
      {!events?<Loading failed={events===null}/>:events.items.length?events.items.map(e=><EventLink key={e.id} event={e}/>):
        <p className="hs-quiet">No events yet. {edit && <a href="#new">Start your first draft</a>}</p>}
    </section>
  </>;
}

function Bars({data}) {
  const days=Array.from({length:14},(_,i)=>{
    const day=today(i-13);
    return {day,value:BigInt(data.days.find(row=>row.day===day)?.face||0)};
  });
  const max=days.reduce((n,d)=>n>d.value?n:d.value,0n);
  if(!max) return <div className="hs-quiet">No ticket sales in {data.currency} yet. Completed payments will appear here.</div>;
  return <div className="hs-bars">{days.map(({day,value},index)=>{
    const height=Number(value*145n/max);
    return <div key={day} tabIndex={0} aria-label={day+' '+amount(data.currency,value)}>
      <span>{day}<br/>{amount(data.currency,value)}</span>
      <svg aria-hidden="true" viewBox="0 0 30 154" preserveAspectRatio="none">
        <rect y={154-height} width="30" height={height} rx="5"/>
      </svg>
      <small>{index%2===0 || index===13?day.slice(-2):''}</small>
    </div>;
  })}</div>;
}

const allocation={face:'Ticket value',coupons:'Platform coupons',commission:'Commission',hostNet:'Your earnings'};
export function Sales() {
  const [filters,set]=useState({from:today(-29),to:today(),currency:'INR'});
  const result=useSales(filters);
  const columns={...allocation,sales:'Buyer payments',refunds:'Refunds',chargebacks:'Chargebacks',net:'Net collections',payouts:'Payouts'};
  return <><Heading title="Sales & refunds"/><section className="hs-box">
    <h2>Organization ledger</h2><p>The platform covers coupons. Your earnings are the full ticket value less commission. Payouts are shown separately. Select up to 366 days in UTC.</p>
    <form className="hs-inline" onSubmit={e=>{e.preventDefault();set(fields(e));}}>
      <label>From<input required type="date" name="from" defaultValue={filters.from}/></label>
      <label>Through<input required type="date" name="to" defaultValue={filters.to}/></label>
      <label>Currency<select name="currency" defaultValue={filters.currency}>
        {Intl.supportedValuesOf('currency').map(c=><option key={c}>{c}</option>)}</select></label>
      <button className="hs-primary">Apply</button>
    </form></section>
    {!result?<Loading failed={result===null}/>:<>
      <section className="hs-box"><h2>Totals · {result.currency}</h2><Balance row={result.totals} columns={columns} currency={result.currency}/></section>
      <section className="hs-box"><h2>Daily breakdown</h2>
        {result.days.length?[...result.days].reverse().map(d=><details key={d.day}>
          <summary>{d.day} · {amount(result.currency,d.hostNet)} earned</summary>
          <Balance row={d} columns={columns} currency={result.currency}/>
        </details>):<p>No transactions in this period and currency.</p>}
      </section></>}
  </>;
}

export function Balance({row,currency,columns=allocation}) {
  return <dl className="hs-balance hs-amounts">{Object.entries(columns).map(([k,label])=><div key={k} data-amount={k}>
    <dt>{label}</dt><dd>{amount(currency,row[k])}</dd></div>)}</dl>;
}
