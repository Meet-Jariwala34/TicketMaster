import {Transactions} from './Transactions';
import {Skeleton} from '../../app/Skeleton';
import React, { useEffect, useState } from 'react';
import { Plus, TrendingUp, ReceiptText, Wallet, Landmark, ChartColumn } from 'lucide-react';
import { api } from '../seat-picker/api';

const day=offset=>new Date(Date.now()-offset*86400000).toISOString().slice(0,10);
const fields={sales:'Buyer payments',refunds:'Refunds',chargebacks:'Chargebacks',net:'Net collections',
  face:'Ticket value',coupons:'Platform coupons',commission:'Commission',hostNet:'Host earnings',
  payouts:'Payouts',tax:'Tax',fees:'Additional fees',earnings:'Platform earnings',costs:'Costs',
  adjustments:'Adjustments',profit:'Platform profit'};
const metrics=[['profit',TrendingUp],['earnings',Landmark],['hostNet',Wallet],['net',ReceiptText]];
const displayDate=iso=>new Date(iso+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});

// Intl accepts exact decimal strings. Avoid converting large ledger totals to Number.
function formatter(currency) {
  const fmt=new Intl.NumberFormat('en-IN',{style:'currency',currency,trailingZeroDisplay:'stripIfInteger'});
  const scale=fmt.resolvedOptions().maximumFractionDigits;
  return minor=>{
    const digits=minor.replace('-','').padStart(scale+1,'0');
    return fmt.format((minor.startsWith('-')?'-':'')+(scale?digits.slice(0,-scale)+'.'+digits.slice(-scale):digits));
  };
}

export function Finance({revision,open,fail}) {
  const [filters,apply]=useState(()=>({from:day(29),to:day(0),currency:'INR'}));
  const [report,show]=useState(null);
  const [busy,setBusy]=useState(true);
  useEffect(()=>{
    const controller=new AbortController();
    setBusy(true);show(null);
    api('/admin/reports?'+new URLSearchParams(filters),{signal:controller.signal})
      .then(result=>{if (!controller.signal.aborted) show(result);})
      .catch(fail).finally(()=>{if (!controller.signal.aborted) setBusy(false);});
    return ()=>controller.abort();
  },[filters,revision]);
  function submit(e) {
    e.preventDefault();
    const data=Object.fromEntries(new FormData(e.currentTarget));
    data.currency=data.currency.trim().toUpperCase();
    if (!data.hostId.trim()) delete data.hostId;
    else data.hostId=data.hostId.trim();
    apply(data);
  }
  const money=formatter(filters.currency);
  return <>
    <div className="row heading"><div><span className="local">Ledger · UTC</span><h1>Financial overview</h1></div>
      {open && <button className="primary" onClick={()=>open({section:'entries',defaults:filters})}><Plus size={18}/>Record entry</button>}
    </div>
    <form onSubmit={submit} className="panel filters">
      <label>From<input type="date" name="from" required defaultValue={filters.from}/></label>
      <label>Through<input type="date" name="to" required defaultValue={filters.to}/></label>
      <label>Currency<input name="currency" required pattern="[a-zA-Z]{3}" maxLength={3} defaultValue={filters.currency}/></label>
      <label>Host ID<input name="hostId" placeholder="All hosts" maxLength={36}/></label>
      <button className="secondary">Apply</button>
    </form>
    {busy ? <Skeleton label="Reading the ledger"/> : report && <>
      <div className="metrics">
        {metrics.map(([key,Icon])=><article className="panel" key={key}>
          <div className="row">{fields[key]} <Icon size={19}/></div><strong>{money(report.totals[key])}</strong>
        </article>)}
      </div>
      <div className="breakdown">
        <section className="panel">
          <div className="row"><h2>Buyer payments</h2><span className="staff-tag">{filters.currency}</span></div>
          {report.days.length ? <><Daily rows={report.days} money={money}/>
            <dl className="cash-summary">{['sales','refunds','chargebacks','net'].map(key=>
              <div className="row" key={key}><dt>{fields[key]}</dt><dd>{money(report.totals[key])}</dd></div>)}</dl></> :
            <div className="quiet"><ChartColumn size={36}/><h3>No ledger entries</h3>
              <p>Choose another date range or currency. Completed payments appear here after processing.</p></div>}
        </section>
        <section className="panel calculation"><h2>Profit breakdown</h2>
          <dl>{['commission','fees','coupons','costs','adjustments','profit'].map(key=>
            <div className="row" key={key}><dt>{fields[key]}</dt>
              <dd>{money(key==='coupons'?String(-BigInt(report.totals[key])):report.totals[key])}</dd></div>)}</dl>
          <p>Coupons are funded by the platform. Host earnings equal ticket value less commission. Only recorded costs are included.</p>
        </section>
      </div>
      <Transactions filters={filters} money={money} count={report.totals.transactions} fail={fail}/>
      {report.days.length>0 && <section className="panel ledger">
        <h2>Daily ledger</h2>
        <div className="day-list">
          <p>Select a day to see the breakdown.</p>
          {[...report.days].reverse().map(row=><details key={row.day}>
            <summary>{row.day}<span>{money(row.net)} net</span></summary>
            <dl>{Object.keys(fields).map(key=>
              <div key={key} className="row"><dt>{fields[key]}</dt><dd>{money(row[key])}</dd></div>)}</dl>
          </details>)}
        </div>
        <div className="scroll" tabIndex={0} role="region" aria-label="Daily ledger by date">
          <table><thead><tr><th>Day (UTC)</th>{Object.values(fields).map(label=><th key={label}>{label}</th>)}</tr></thead>
            <tbody>{[...report.days].reverse().map(row=><tr key={row.day}><th>{row.day}</th>
              {Object.keys(fields).map(key=><td key={key}>{money(row[key])}</td>)}</tr>)}</tbody>
            <tfoot><tr><th>Total</th>{Object.keys(fields).map(key=><td key={key}>{money(report.totals[key])}</td>)}</tr></tfoot>
          </table>
        </div>
      </section>}
    </>}
  </>;
}

function Daily({rows,money}) {
  const recent=rows.slice(-7);
  const max=recent.reduce((n,r)=>BigInt(r.sales)>n?BigInt(r.sales):n,1n);
  return <><p>{recent.length===1?'Payments on the latest active day':'Payments on the last '+recent.length+' days with activity'}</p>
    <div className="days">{recent.map(row=><div key={row.day}>
      <span>{displayDate(row.day)}</span>
      <svg aria-hidden="true" width="100%" height="12" viewBox="0 0 100 12" preserveAspectRatio="none">
        <rect width="100" height="12" fill="var(--light)"/>
        <rect width={Number(BigInt(row.sales)*10000n/max)/100} height="12" fill="var(--accent)"/>
      </svg>
      <b>{money(row.sales)}</b>
    </div>)}</div>
  </>;
}
