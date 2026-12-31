import {Skeleton} from '../../app/Skeleton';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Clock3, CreditCard, RefreshCw, ShieldCheck, Ticket } from 'lucide-react';
import { api, message, money, when } from '../seat-picker/api';
import {Savings} from '../seat-picker/Coupon';
import './checkout.css';

const Passes=React.lazy(()=>import('../my-tickets/Passes'));
const titles={confirmed:'Your tickets are ready',pending_payment:'Checkout',expired:'Reservation expired',cancelled:'Order cancelled',refunded:'Order refunded'};

function Confirmation({payment}) {
  const [delayed,delay]=useState(false);
  useEffect(()=>{
    const timer=setTimeout(()=>delay(true),10000);
    return ()=>clearTimeout(timer);
  },[]);
  if (payment.mode==='local' && !payment.workerRecent) return <div className="worker-notice" role="status">
    <strong>Waiting for the local payment worker</strong>
    <p>No successful worker check in the last 30 seconds. Start the worker in a second terminal if it’s stopped.</p>
    <code>npm run payment:worker</code>
    <p>Keep this order open. We’ll check automatically until the reservation expires. Don’t submit again.</p>
  </div>;
  return <div className="mt-5" role="status">
    <strong>{payment.provider==='stripe'?'Waiting for Stripe Checkout…':'Confirming your order…'}</strong>
    {delayed && <p className="muted mt-2">This is taking longer than usual. Don’t pay again.
      {payment.mode==='local' && <> Check the queue with <code>npm run payment:status</code>.</>}</p>}
  </div>;
}

export default function Checkout({id,account,signIn}) {
  const url='/orders/'+encodeURIComponent(id);
  const [order,setOrder]=useState(null);
  const [payment,setPayment]=useState(null);
  const [pending,wait]=useState(false);
  const [submitted,submit]=useState(null);
  const [error,fail]=useState('');
  const [revision,reload]=useState(0);
  const [seconds,tick]=useState(0);
  const attempt=useRef(null);
  const latest=useRef(0);
  const refresh=()=>{fail('');reload(n=>n+1);};

  const load=useCallback(async()=>{
    const version=++latest.current;
    const [receipt,state]=await Promise.all([api(url),api(url+'/payment')]);
    if (version!==latest.current) return;
    setOrder({...receipt,received:Date.now()});
    setPayment(state);
  },[url]);
  useEffect(()=>{
    load().catch(error=>fail(message(error)));
    return ()=>{latest.current++;};
  },[load,revision]);

  const status=payment?.orderStatus;
  const active=status==='pending_payment';
  const confirming=payment?.status==='pending' && (payment.provider!=='local' || payment.submitted || submitted===payment.id);
  useEffect(()=>{
    if (!active) return;
    const end=order.received+Date.parse(order.expiresAt)-Date.parse(order.serverTime);
    let expired=false;
    function update() {
      const remaining=Math.max(0,Math.ceil((end-Date.now())/1000));
      tick(remaining);
      if (!remaining && !expired) {
        expired=true;
        load().catch(error=>fail(message(error)));
      }
    }
    update();
    const timer=setInterval(update,1000);
    return ()=>clearInterval(timer);
  },[order,active,load]);

  useEffect(()=>{
    if (pending || error || !((active && confirming) || payment?.refundStatus==='pending')) return;
    // Only retry status reads. A failed connection must never replay a payment.
    let stopped=false,timer;
    async function poll(retries=0) {
      try { await load(); }
      catch (error) {
        if (stopped) return;
        if (retries<3 && (!error.status || error.status>=500))
          timer=setTimeout(()=>poll(retries+1),1500*2**retries);
        else fail(message(error));
      }
    }
    timer=setTimeout(poll,payment.checkoutUrl?4000:1500);
    return ()=>{stopped=true;clearTimeout(timer);};
  },[payment,pending,error,active,confirming,load]);

  async function act(action) {
    wait(true);
    fail('');
    latest.current++;
    const csrf=account.csrf;
    try {
      if (action==='begin') {
        attempt.current ??= crypto.randomUUID();
        await api(url+'/payment',{method:'POST',csrf,key:attempt.current,data:{}});
        attempt.current=null;
      } else if (action==='cancel') {
        await api('/holds/'+order.holdId,{method:'DELETE',csrf});
      } else {
        await api(url+'/payment/simulate',{method:'POST',csrf,data:{attemptId:payment.id,outcome:action}});
        submit(payment.id);
      }
      await load();
    } catch (error) {
      fail(message(error));
      if (error.status===401) signIn();
      if (error.status===409) await load().catch(()=>{});
    } finally {wait(false);}
  }

  if (!order) return error ? <div className="sheet"><p role="alert">{error}</p>
    <button className="link mt-4" onClick={refresh}>Try again</button></div> : <Skeleton kind="booking" label="Loading checkout"/>;
  const total=money(order.currency,order.totalMinor);
  const clock=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
  const back='?event='+order.eventId+'&show='+order.performanceId;
  const local=payment.mode==='local';
  return <div className="checkout">
    <div className="type flex items-center gap-2">
      {status==='confirmed'?<><CheckCircle2 size={16}/> Booking confirmed</>:<>Order · {id.slice(0,8)}</>}
    </div>
    <h1>{titles[status]}</h1>
    {status==='confirmed' ? <React.Suspense fallback={<Skeleton label="Loading your tickets"/>}>
      <Passes url={url} total={total} order={order}/>
    </React.Suspense> : <div className="pay-grid">
      <section className="sheet">
        <div className="type flex items-center gap-2"><Ticket size={19}/>Your order</div>
        <h2 className="mt-4">{order.title}</h2>
        <p className="muted mt-2">{when({...order,timeZone:payment.timeZone || 'UTC'},
          {weekday:'short',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'})}</p>
        {payment.venue && <p className="muted mt-1">{payment.venue}, {payment.city} · {payment.hall}</p>}
        <div className="selection">
          {order.items.map(item=><div className="item" key={item.seatId}>
            <strong>{item.row}{item.label}</strong><span>{item.section}</span><b>{money(order.currency,item.totalMinor)}</b>
          </div>)}
        </div>
        <Savings offer={order}/>
        <div className="total"><span>Total · {order.items.length} {order.items.length===1?'seat':'seats'}</span><b>{total}</b></div>
        {active && <div className="timer"><Clock3 size={18}/>Time left <b role="timer">{clock}</b></div>}
        <p className="muted text-xs mt-5 break-all">Order {order.id}</p>
      </section>
      <section className="sheet pay-panel">
        <div className="flex justify-between items-center gap-3">
          <h2>{active?'Payment':'Payment status'}</h2>
          <button onClick={refresh} disabled={pending} className="link"><RefreshCw size={15}/>Refresh</button>
        </div>
        {error && <p className="warning" role="alert">{error}</p>}
        {active ? <>
          <div className="gateway"><CreditCard/>
            <div><strong>{!payment.mode?'Setup required':!order.totalMinor?'Complimentary entry':local?(import.meta.env.VITE_PORTFOLIO==='1'?'Demo checkout · No card required':'Local payment simulator'):'Stripe Checkout · Test mode'}</strong>
              <p className="muted text-sm mt-1">{!payment.mode?'Run npm run setup:payments and restart the server.':
                !order.totalMinor?'No charge is required.':local?'Test a successful or declined payment. No money moves.':'Use a Stripe test card on the hosted payment page.'}</p>
            </div>
          </div>
          {payment.status==='failed' && <p className="warning" role="alert">Payment failed. Your seats are held until the timer ends. Try again.</p>}
          {confirming ? payment.checkoutUrl ?
            <a className="primary flex items-center" href={payment.checkoutUrl}>Open Stripe Checkout · {total}</a>
            : <Confirmation key={payment.id} payment={payment}/>
            : payment.status==='pending' && payment.provider==='local' && local ?
            <><button className="primary" disabled={pending || !seconds} onClick={()=>act('captured')}>Approve test payment · {total}</button>
              <button className="secondary" disabled={pending || !seconds} onClick={()=>act('failed')}>Simulate decline</button></>
            : <button className="primary" disabled={pending || !seconds || !payment.mode} onClick={()=>act('begin')}>
                {!order.totalMinor?'Confirm free tickets':payment.status==='failed'?'Retry payment':(import.meta.env.VITE_PORTFOLIO==='1'?'Start test payment · ':'Start payment · ')+total}</button>}
          <p className="protection"><ShieldCheck size={18}/>Tickets appear after server confirmation.</p>
          <button className="link mx-auto mt-4" disabled={pending || (confirming && !payment.checkoutUrl)} onClick={()=>act('cancel')}>Cancel order and release seats</button>
        </> : <>
          <p className="mt-4" role="status">{payment.refundStatus==='succeeded'?'Refund confirmed. No tickets were issued.':
            payment.refundStatus==='pending'?'A late payment arrived. Refund pending.':
            'These seats are no longer reserved. No tickets were issued.'}</p>
          <a className="primary flex items-center" href={back}>Choose seats again</a>
        </>}
      </section>
    </div>}
  </div>;
}
