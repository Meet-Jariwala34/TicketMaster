import React,{useEffect,useState} from 'react';
import {ChevronDown,ChevronLeft,ChevronRight} from 'lucide-react';
import {Skeleton} from '../../app/Skeleton';
import {api} from '../seat-picker/api';

const labels={fee:'Additional fee',cost:'Expense',sale:'Payment',reversal:'Reversal',tax:'Tax',
  adjustment:'Adjustment',refund:'Refund',payout:'Payout',chargeback:'Chargeback'};
const time=new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});

export function Transactions({filters,money,count,fail}) {
  const [stack,move]=useState([]);
  const [page,set]=useState(null);
  const [busy,load]=useState(true);
  useEffect(()=>{
    const controller=new AbortController();
    const params=new URLSearchParams({...filters,limit:10});
    if(stack.length) params.set('cursor',stack.at(-1));
    load(true);
    api('/admin/transactions?'+params,{signal:controller.signal})
      .then(result=>{if(!controller.signal.aborted) set(result);})
      .catch(error=>{if(!controller.signal.aborted) {set(null);fail(error);}})
      .finally(()=>{if(!controller.signal.aborted) load(false);});
    return ()=>controller.abort();
  },[filters,stack]);
  return <section className="panel transactions">
    <div className="row"><h2>Transactions</h2><span className="staff-tag">{count} total</span></div>
    <p>Newest first · UTC · Select a row for the calculation and reference numbers.</p>
    {busy ? <Skeleton label="Reading transactions"/> : !page ?
      <button className="secondary" onClick={()=>move([...stack])}>Retry transactions</button> :
      !page.items.length ? <p>No transactions in this period.</p> : <>
        <div className="tx-line tx-head" aria-hidden="true"><span>Host / activity</span><span>Amount</span>
          <span>Coupon</span><span>Commission</span><span>Host earnings</span><span>Profit / loss</span></div>
        {page.items.map(row=>{
          const booking=row.seats>0;
          const title=booking && row.kind==='sale' ? row.event : labels[row.kind];
          return <details key={row.id}>
            <summary className="tx-line">
              <span className="tx-title"><ChevronDown size={16}/><span>{row.host}<small>{title} · {time.format(new Date(row.createdAt))}</small></span></span>
              <span data-label="Amount">{money(row.amount)}</span>
              <span data-label="Coupon">{booking?money(row.coupons):'—'}</span>
              <span data-label="Commission">{booking?money(row.commission):'—'}</span>
              <span data-label="Host earnings">{booking?money(row.hostNet):'—'}</span>
              <b data-label="Profit / loss" className={BigInt(row.profit)<0n?'loss':'gain'}>{money(row.profit)}</b>
            </summary>
            <div className="tx-detail">
              <strong>{booking && row.kind==='sale'?'Booking':labels[row.kind]} · {row.event || row.host}</strong>
              {booking && <p>{row.seats} {row.seats===1?'seat':'seats'} · Face value {money(row.face)} · Commission {row.rateBps/100}% per seat
                {row.couponCode && <> · Platform coupon <b>{row.couponCode}</b></>}</p>}
              {row.orderId && <small>Order {row.orderId}</small>}
              <small>Host {row.hostId}</small><small>Transaction {row.id}</small>
            </div>
          </details>;
        })}
      </>}
    {(stack.length>0 || page?.nextCursor) && <div className="row pager">
      <button disabled={busy||!stack.length} onClick={()=>move(stack.slice(0,-1))}><ChevronLeft size={16}/>Previous</button>
      <small>Page {stack.length+1}</small>
      <button disabled={busy||!page?.nextCursor} onClick={()=>move([...stack,page.nextCursor])}>Next<ChevronRight size={16}/></button>
    </div>}
  </section>;
}
