import {Skeleton} from '../../app/Skeleton';
import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { api, message, money } from './api';

function Modal({title,close,children}) {
  const ref=useRef(null);
  useEffect(()=>{ref.current.showModal();},[]);
  return <dialog ref={ref} className="box-dialog" onCancel={close} aria-label={title}>
    <div className="flex justify-between items-center gap-2 mb-5">
      <h2>{title}</h2>
      <button className="mode" aria-label="Close" onClick={close}><X/></button>
    </div>
    {children}
  </dialog>;
}

export function SignIn({csrf,connected,close,accountPage=false}) {
  const [create,change]=useState(false);
  const [error,fail]=useState('');
  const [busy,save]=useState(false);
  async function submit(event) {
    event.preventDefault();
    const {name,email,password}=Object.fromEntries(new FormData(event.currentTarget));
    save(true);
    fail('');
    try {
      if (create) await api('/users',{method:'POST',csrf,data:{name,email,password}});
      const token=await api('/sessions',{method:'POST',csrf,data:{email,password}});
      connected({csrf:token.csrfToken,user:await api('/me')});
    } catch (error) { fail(message(error)); }
    finally { save(false); }
  }
  return <Modal title={create?'Create account':'Sign in'} close={()=>{if (!busy) close();}}>
    <p className="muted mb-5">{accountPage?'Manage your preferences, saved events and bookings.':'Your selection stays here while you sign in. Seats are reserved only after you place a hold.'}</p>
    <form onSubmit={submit}>
      {create && <label>Name<input required autoComplete="name" name="name" maxLength={120}/></label>}
      <label>Email<input required type="email" name="email" autoComplete="email" maxLength={320}/></label>
      <label>Password<input required type="password" name="password" minLength={create?12:1}
        autoComplete={create?'new-password':'current-password'} maxLength={128}/></label>
      {create && <p className="muted">Use at least 12 characters.</p>}
      {error && <p className="warning" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy?'Please wait…':create?'Create account':'Sign in'}</button>
      <button type="button" className="link mx-auto mt-4" disabled={busy} onClick={()=>{change(!create);fail('');}}>
        {create?'Already registered? Sign in':'Create a buyer account'}
      </button>
    </form>
  </Modal>;
}

const statusName={pending_payment:'Pending payment',expired:'Expired',cancelled:'Cancelled',confirmed:'Confirmed',refunded:'Refunded'};

export function History({close}) {
  const [items,set]=useState([]);
  const [cursor,more]=useState(null);
  const [busy,wait]=useState(true);
  const [error,fail]=useState('');
  async function load(next) {
    wait(true);
    try {
      const data=await api('/me/orders?limit=10'+(next?'&cursor='+next:''));
      set(prev=>[...prev,...data.items]);
      more(data.nextCursor);
    } catch (error) { fail(message(error)); }
    finally { wait(false); }
  }
  useEffect(()=>{load();},[]);
  return <Modal title="My orders" close={close}>
    {items.map(order=><Order key={order.id} order={order}/>)}
    {error && <p role="alert">{error}</p>}
    {busy ? <Skeleton label="Loading orders"/> : !items.length && !error && <p>No orders yet. Reserve seats and start checkout to create one.</p>}
    {cursor && <button className="link mt-4" disabled={busy} onClick={()=>load(cursor)}>Show more</button>}
  </Modal>;
}

function Order({order}) {
  const [detail,show]=useState(null);
  const [error,fail]=useState('');
  async function toggle() {
    if (detail) return show(null);
    try { show(await api('/orders/'+order.id)); }
    catch (error) { fail(message(error)); }
  }
  return <div className="order-line">
    <button className="w-full justify-between" aria-expanded={Boolean(detail)} onClick={toggle}>
      <span>{statusName[detail?.status || order.status]} · {money(order.currency,order.totalMinor)}</span>
      <span className="link">{detail?'Hide':'Details'}</span>
    </button>
    <time className="muted">{new Date(order.createdAt).toLocaleString()}</time>
    {error && <p role="alert">{error}</p>}
    {detail && <div className="mt-2">
      <strong>{detail.title}</strong>
      <p>{detail.items.map(s=>s.section+' '+s.row+s.label).join(', ')}</p>
      <p className="muted text-xs">Order {detail.id}</p>
      <a className="link block mt-2" href={'?event='+detail.eventId+'&show='+detail.performanceId+'&order='+detail.id}>
        {detail.status==='confirmed'?'View tickets':detail.status==='pending_payment'?'Continue to payment':'View payment status'}
      </a>
      {detail.status==='pending_payment' && <a className="link" href={'?event='+detail.eventId+'&show='+detail.performanceId+'&hold='+detail.holdId}>View reservation</a>}
    </div>}
  </div>;
}
