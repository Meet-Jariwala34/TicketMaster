import {Skeleton} from '../../app/Skeleton';
import {Brand} from '../../app/Brand';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, CalendarDays, Clock3, LockKeyhole, MapPin, RefreshCw, X } from 'lucide-react';
import { api, message, money, session, when } from './api';
import { SignIn, History } from './Account';
import {Coupon,Savings} from './Coupon';
import {photo} from '../discovery/EventCard';
import SaveEvent from '../account/SaveEvent';
import SeatMap from './SeatMap';
import './booking.css';

const params=new URLSearchParams(location.search);
const orderId=params.get('order');
const Checkout=React.lazy(()=>import('../checkout/Checkout'));

export default function Booking({eventId}) {
  const [account,setAccount]=useState(null);
  const [event,setEvent]=useState(null);
  const [show,select]=useState(null);
  const [modal,open]=useState('');
  const [error,fail]=useState('');
  const [pending,wait]=useState(false);
  const [generation,reset]=useState(0);
  useEffect(()=>{
    if (orderId) {
      document.title='Order · TicketMaster';
      session().then(setAccount).catch(error=>fail(message(error)));
      return;
    }
    const url='/events/'+encodeURIComponent(eventId);
    Promise.all([api(url),api(url+'/performances?limit=50'),session()])
      .then(([info,{items},auth])=>{
        if (!items.length) return fail('No public showtimes are available.');
        setAccount(auth);
        setEvent({...info,items});
        select(items.find(s=>s.id===params.get('show')) || items.find(s=>s.salesOpen) || items[0]);
        document.title=info.title+' · TicketMaster';
      }).catch(error=>fail(message(error)));
  },[eventId]);
  function change(slot) {
    if (slot.id===show.id) return;
    params.set('show',slot.id);
    params.delete('hold');
    history.replaceState(null,'','?'+params);
    select(slot);
  }
  async function logout() {
    wait(true);
    try {
      await api('/sessions/current',{method:'DELETE',csrf:account.csrf});
      setAccount(await session());
      reset(g=>g+1);
    } catch (error) { fail(message(error)); }
    finally { wait(false); }
  }
  const signIn=()=>open('login');
  return <div className="booking">
    <header><div className="wrap flex justify-between items-center">
      <Brand/>
      {account && (account.user ? <div className="flex items-center gap-4">
        <button disabled={pending} className="link" onClick={()=>open('orders')}>My orders</button>
        <button disabled={pending} className="signout" onClick={logout}>Sign out</button>
      </div> : <button className="link" onClick={signIn}>Sign in</button>)}
    </div></header>
    <main className="wrap">
      <a className="back" href="./"><ArrowLeft size={16}/>All events</a>
      {error && <p className="warning" role="alert">{error}</p>}
      {orderId && account ? account.user ?
        <React.Suspense fallback={<Skeleton kind="booking" label="Loading booking"/>}>
          <Checkout id={orderId} key={account.user.id} account={account} signIn={signIn}/>
        </React.Suspense> : <section className="sheet">
          <h2>Sign in to see your order</h2>
          <button className="link mt-4" onClick={signIn}>Sign in to continue</button>
        </section> : !show ? !error && <Skeleton kind="booking" label="Loading booking"/> : <>
        <div className="event-head">
          <img src={photo(event)} alt="" className="show-cover" width="172" height="114"/>
          <div className="show-caption">
            <div className="type">{event.category} · {event.hostName}</div>
            <h1>{event.title}</h1>
            <div className="meta">
              <span><CalendarDays/>{when(show,{weekday:'short',day:'numeric',month:'short',year:'numeric'})}</span>
              <span><MapPin/>{show.venue}, {show.city} · {show.hall}</span>
            </div>
          </div>
          <div role="group" aria-label="Showtimes" className="showtimes">
            {event.items.map(slot=><button key={slot.id} aria-pressed={slot.id===show.id}
              disabled={pending} onClick={()=>change(slot)}>
              {event.items.length>1 && <small>{slot.city} · {when(slot,{day:'numeric',month:'short'})} · {slot.hall}</small>}
              {when(slot,{hour:'numeric',minute:'2-digit'})}
            </button>)}
          </div>
        </div>
        {account.user && <SaveEvent key={account.user.id} eventId={eventId} account={account}/>}
        <Performance key={show.id+generation} show={show} account={account}
          signIn={signIn} pending={pending} wait={wait}/>
      </>}
    </main>
    {modal==='login' && <SignIn csrf={account.csrf} close={()=>open('')}
      connected={auth=>{setAccount(auth);open('');}}/>}
    {modal==='orders' && <History close={()=>open('')}/>}
  </div>;
}

function Performance({show,account,signIn,pending,wait}) {
  const [map,setMap]=useState(null);
  const [chosen,pick]=useState([]);
  const [quote,setQuote]=useState(null);
  const [couponCode,setCode]=useState('');
  const [couponError,couponIssue]=useState('');
  const [preview,discount]=useState(null);
  const applied=preview && preview.holdId===quote?.id ? preview : null;
  useEffect(()=>{setCode('');discount(null);couponIssue('');},[quote?.id,quote?.orderId]);
  const [notice,tell]=useState('');
  const [error,fail]=useState('');
  const [syncing,sync]=useState(true);
  const [revision,reload]=useState(0);
  const attempt=useRef(null);
  const latest=useRef(null);
  const user=account.user;

  // All pages belong to one price version. Discard superseded responses.
  const refresh=useCallback(async()=>{
    latest.current?.abort();
    const controller=new AbortController();
    latest.current=controller;
    const {signal}=controller;
    sync(true);
    try {
      const rows=[];
      let cursor,version;
      do {
        const page=await api('/performances/'+show.id+'/seats?limit=200'+(cursor?'&cursor='+cursor:''),{signal});
        if (version!==undefined && version!==page.priceVersion) throw Error('Changed prices');
        rows.push(...page.items);
        version=page.priceVersion;
        cursor=page.nextCursor;
      } while (cursor);
      if (signal.aborted) return;
      setMap({rows,version});
    } catch (error) {
      if (!signal.aborted) fail(message(error));
    } finally { if (!signal.aborted) sync(false); }
  },[show.id]);

  const recover=useCallback(async()=>{
    if (!user) return;
    const {items}=await api('/me/holds?performanceId='+show.id);
    const item=items.find(h=>h.id===params.get('hold')) || items[0];
    if (item) {
      const data=await api('/holds/'+item.id);
      if (data.status==='active') {
        setQuote({...data,received:Date.now()});
        pick([]);
        return;
      }
    }
    setQuote(null);
  },[show.id,user]);

  // Never submit a smaller group because a seat vanished during login.
  useEffect(()=>{
    if (map && !quote && chosen.some(id=>!map.rows.some(s=>s.id===id && s.available))) {
      pick([]);
      fail('Availability changed. Review the map and select your seats again.');
    }
  },[map,quote,chosen]);

  useEffect(()=>{
    let current=true;
    wait(true);
    Promise.all([refresh(),recover()]).catch(error=>{if(current) fail(message(error));})
      .finally(()=>{if(current) wait(false);});
    return ()=>{current=false;latest.current?.abort();};
  },[refresh,recover,wait,revision]);

  const [remaining,tick]=useState(0);
  useEffect(()=>{
    if (!quote) return;
    const end=quote.received+Date.parse(quote.expiresAt)-Date.parse(quote.serverTime);
    function update() {
      const seconds=Math.max(0,Math.ceil((end-Date.now())/1000));
      tick(seconds);
      if (!seconds) {
        setQuote(null);
        tell('Your reservation expired. You can choose seats again.');
        refresh();
      }
    }
    update();
    const timer=setInterval(update,1000);
    return ()=>clearInterval(timer);
  },[quote,refresh]);

  function choose(id) {
    fail('');tell('');
    if (chosen.includes(id)) pick(chosen.filter(s=>s!==id));
    else if (chosen.length===8) fail('Choose up to eight seats per performance.');
    else pick([...chosen,id]);
  }
  async function act(action) {
    if (!user) return signIn();
    wait(true); fail(''); tell('');
    const csrf=account.csrf;
    try {
      if (action==='coupon') {
        couponIssue('');
        const offer=await api('/coupons/preview',{method:'POST',csrf,data:{holdId:quote.id,couponCode}});
        discount(offer);
        tell('Coupon applied. You save '+money(offer.currency,offer.couponDiscountMinor)+'.');
        return;
      }
      if (action==='release') {
        const result=await api('/holds/'+quote.id,{method:'DELETE',csrf});
        setQuote(null);
        tell(result.status==='converted'?'This order was already confirmed. Check My orders.':result.status==='expired'?'The hold expired.':quote.orderId?'Order cancelled and seats released.':'Seats released.');
        await refresh();
        return;
      }
      const holding=action==='hold';
      const data=holding ? {performanceId:show.id,seatIds:[...chosen].sort(),expectedPriceVersion:map.version}
        : {holdId:quote.id,...(applied && {couponCode:applied.couponCode})};
      const intent=JSON.stringify(data);
      if (attempt.current?.intent!==intent) attempt.current={intent,key:crypto.randomUUID()};
      const result=await api(holding?'/holds':'/orders',{method:'POST',csrf,data,key:attempt.current.key});
      // A retry can return an older receipt. Read current ownership and server time.
      const current=await api('/holds/'+result.holdId);
      attempt.current=null;
      pick([]);
      if (current.status==='active') setQuote({...current,received:Date.now()});
      else {
        setQuote(null);
        tell('This reservation has ended. Please select seats again.');
        await refresh();
      }
    } catch (error) {
      if (error.code==='COUPON_UNAVAILABLE' || (action==='coupon' && error.code==='INVALID_INPUT')) {
        discount(null);
        couponIssue(error.code==='INVALID_INPUT'?'Use 3–40 letters, numbers, hyphens or underscores.':message(error));
        return;
      }
      fail(message(error));
      if (error.status===401) signIn();
      if (error.status===409) {
        attempt.current=null;
        setQuote(null);
        pick([]);
        await refresh();
        await recover().catch(()=>{});
      }
    } finally { wait(false); }
  }

  const selected=quote ? quote.items : (map?.rows || []).filter(seat=>chosen.includes(seat.id));
  const total=quote ? (applied?.totalMinor ?? quote.totalMinor) : selected.reduce((n,s)=>n+s.priceMinor,0);
  const ordered=quote?.orderId;
  const time=String(Math.floor(remaining/60)).padStart(2,'0')+':'+String(remaining%60).padStart(2,'0');
  return <div className="booking-grid">
    <section className="sheet">
      <div className="flex justify-between items-center gap-2">
        <h2>{quote?'Your reserved seats':'Choose your seats'}</h2>
        <button className="link" disabled={syncing || pending} onClick={()=>{fail('');tell('');reload(n=>n+1);}}><RefreshCw size={15}/>Refresh</button>
      </div>
      {!map ? error ? <p role="status">Unable to load seats.</p> : <Skeleton kind="seats" label="Loading seat map"/> :
        !map.rows.length ? <p className="py-10">No seats are listed yet.</p> :
        <SeatMap seats={map.rows} chosen={chosen} held={quote} disabled={pending || syncing} choose={choose}/>}
      {!quote && map && !map.rows.some(s=>s.available) && <p className="warning">No seats available. Try another showtime.</p>}
    </section>
    <aside className="sheet receipt">
      <h2>{ordered?'Order summary':quote?'Reservation':'Your selection'}</h2>
      {user && <p className="muted text-sm mt-1">Signed in as {user.display_name}</p>}
      {quote && <div className="timer"><Clock3 size={19}/>Time left <b role="timer">{time}</b></div>}
      {ordered && <div className="order-note"><strong>Pending payment</strong>
        <p>No payment has been taken. No ticket has been issued.</p>
        <p className="text-xs mt-2">Order {ordered}</p>
      </div>}
      <div className="selection">
        {!selected.length ? <p className="muted">Select up to 8 seats. You’ll have up to 5 minutes to review them.</p> :
          selected.map(s=><div className="item" key={s.seatId || s.id}>
            <strong>{s.row}{s.label}</strong><span>{s.section}</span><b>{money(show.currency,s.totalMinor ?? s.priceMinor)}</b>
            {!quote && <button aria-label={'Remove '+s.row+s.label} disabled={pending} onClick={()=>choose(s.id)}><X size={15}/></button>}
          </div>)}
      </div>
      {!quote && <p className="muted text-sm mb-4">Have a coupon? Enter it after you hold your seats.</p>}
      {quote && !ordered && !applied && <Coupon code={couponCode} change={value=>{setCode(value);couponIssue('');}}
        error={couponError} disabled={pending} apply={()=>act('coupon')}/>}
      <Savings offer={ordered?quote:applied} disabled={pending}
        remove={ordered?null:()=>{discount(null);setCode('');tell('Coupon removed.');}}/>
      <div className="total"><span>Total · {selected.length} {selected.length===1?'seat':'seats'}</span><b>{money(show.currency,total)}</b></div>
      {error && <p role="alert" className="warning">{error}</p>}
      {notice && <p role="status" className="mt-4">{notice}</p>}
      {ordered && <a className="primary flex items-center" href={'?event='+quote.eventId+'&show='+show.id+'&order='+ordered}>Continue to payment</a>}
      {!ordered && <button className="primary" disabled={pending || syncing || !selected.length || !show.salesOpen ||
        Boolean(quote && !applied && couponCode.trim())}
        onClick={()=>act(quote?'order':'hold')}>
        {!quote && <LockKeyhole size={17}/>}
        {pending?'Please wait…':!show.salesOpen?'Sales closed':quote?'Create pending order':user?'Hold seats':'Sign in to reserve'}
      </button>}
      {quote && !ordered && !applied && couponCode.trim() &&
        <button className="link mt-3" disabled={pending} onClick={()=>{setCode('');couponIssue('');}}>Clear code to continue without it</button>}
      {quote ? <button className="secondary" disabled={pending} onClick={()=>act('release')}>
        {ordered?'Cancel order and release seats':'Release seats'}
      </button> : <p className="muted text-xs text-center mt-3">Your hold starts after server confirmation.</p>}
      {quote && !ordered && <p className="muted text-sm mt-3">Creating an order keeps the same deadline.</p>}
    </aside>
  </div>;
}
