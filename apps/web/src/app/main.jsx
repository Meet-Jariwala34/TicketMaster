import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { UserRound, Search, MapPin, SlidersHorizontal, ArrowDownWideNarrow, Moon, Sun, X, Ticket, Music2,
  Drama, Trophy, Clapperboard, Mic, LayoutGrid, ChevronDown, CalendarDays, IndianRupee, RotateCcw } from 'lucide-react';
import { api } from '../features/seat-picker/api';
import { EventCard } from '../features/discovery/EventCard';
import '@fontsource-variable/dm-sans';
import './style.css';

const categories = [
  ['', 'All events', LayoutGrid],['concert','Concerts',Music2],['sports','Sports',Trophy],
  ['comedy','Comedy',Mic],['theatre','Theatre',Drama],['film','Films',Clapperboard]
];
const defaults = {q:'',hostId:'',city:'',category:'',sort:'trending',date:'',max:''};
function fromURL() {
  const params = new URLSearchParams(location.search);
  return Object.fromEntries(Object.entries(defaults).map(([key,value])=>[key,params.get(key) || value]));
}
function Discover() {
  const [personal,personalize]=useState(null);
  useEffect(()=>{
    const controller=new AbortController();
    api('/me/account/feed',{signal:controller.signal}).then(personalize).catch(()=>{});
    return ()=>controller.abort();
  },[]);
  const [filters,set] = useState(fromURL);
  const [extended,expand] = useState(Boolean(filters.max || filters.date));
  const [dark,toggle] = useState(()=>localStorage.theme ? localStorage.theme==='dark' : matchMedia('(prefers-color-scheme: dark)').matches);
  const [page,update] = useState({items:[]});
  const [busy,load] = useState('first');
  const [error,fail] = useState('');
  const [retry,refresh] = useState(0);
  const [cursor,more] = useState('');
  const text = useRef([filters.q,filters.city]);
  const change = patch => { more(''); set(current=>({...current,...patch})); };
  const clear = () => { change(defaults); expand(false); };
  useEffect(()=>{
    document.documentElement.classList.toggle('dark',dark);
    localStorage.theme=dark?'dark':'light';
  },[dark]);
  useEffect(()=>{
    const controller=new AbortController();
    const delay=text.current[0]===filters.q && text.current[1]===filters.city ? 0 : 300;
    text.current=[filters.q,filters.city];
    const params=new URLSearchParams(Object.entries(filters).filter(([,v])=>v.trim()));
    history.replaceState(null,'','?'+params);
    if (params.has('max')) {
      params.set('maxPriceMinor',String(Math.round(Number(filters.max)*100)));
      params.delete('max');
    }
    if (cursor) params.set('cursor',cursor);
    params.set('limit','6');
    fail('');
    load(cursor?'next':'first');
    async function fetchPage() {
      try {
        const response=await fetch('/api/v1/events?'+params,{
          credentials:'omit',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(6000)])});
        const data=await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) {
          fail(({400:'Check the search words, date and price.',410:'These results have expired. Refresh to start again.',
            429:'Too many searches. Wait a minute and try again.'})[response.status] || 'Search is temporarily unavailable.');
          return;
        }
        update(prev=>({...data, items:cursor?[...prev.items,...data.items]:data.items}));
      } catch {
        if (!controller.signal.aborted) fail('Could not load events. Check your local API and retry.');
      } finally { if (!controller.signal.aborted) load(''); }
    }
    const timer=setTimeout(fetchPage,delay);
    return ()=>{ clearTimeout(timer); controller.abort(); };
  },[filters,cursor,retry]);
  const active = ['q','hostId','city','category','date','max'].some(key=>filters[key]);
  return <>
    <header><div className="wrap flex items-center justify-between">
      <a className="brand" href="./"><Ticket className="-rotate-12" size={32}/>TicketMaster</a>
      <div className="flex items-center gap-4">
        <a href="?host=1" className="host-link">Become a host</a>
        <a href="?account=1" aria-label="My account" className="account-link"><UserRound size={19}/><span>My account</span></a>
        <button className="mode"  aria-label={dark?'Light mode':'Dark mode'} onClick={()=>toggle(!dark)}>{dark?<Sun/>:<Moon/>}</button>
      </div>
    </div></header>
    <main className="wrap">
      <h1>Discover events</h1>
      <div className="bar">
        <label className="search"><Search size={21}/><input type="search" aria-label="Search events" maxLength={100}
          placeholder="Search events, artists or hosts" value={filters.q} onChange={e=>change({q:e.target.value})}/></label>
        <label className="city"><MapPin size={19}/><input aria-label="City" list="cities" placeholder="All cities" maxLength={100}
          value={filters.city} onChange={e=>change({city:e.target.value})}/>
          <datalist id="cities">{['Mumbai','Pune','Surat'].map(c=><option key={c}>{c}</option>)}</datalist>
        </label>
        <button className="filter" aria-expanded={extended} onClick={()=>expand(!extended)}><SlidersHorizontal size={18}/>Filters{(filters.max||filters.date)?' •':''}</button>
      </div>
      {extended && <div className="extra">
        <label><CalendarDays/>Local date<input aria-label="Local date" type="date" value={filters.date} onChange={e=>change({date:e.target.value})}/></label>
        <label><IndianRupee/>Max price<input aria-label="Maximum price in rupees" type="number" min="0" max="10000000" step="0.01" placeholder="Any" value={filters.max} onChange={e=>change({max:e.target.value})}/></label>
      </div>}
      <div className="toolbar">
        <div className="chips" role="group" aria-label="Categories">{categories.map(([id,label,Icon])=>
          <button key={id} aria-pressed={filters.category===id} onClick={()=>change({category:id})}><Icon size={17}/>{label}</button>)}</div>
        <label className="sort"><ArrowDownWideNarrow size={17}/>
          <select aria-label="Sort events" value={filters.sort} onChange={e=>change({sort:e.target.value})}>
            <option value="trending">Trending</option><option value="soonest">Soonest</option>
          </select><ChevronDown size={15}/></label>
      </div>
      {filters.hostId && <p className="muted mt-4">Showing events from one host. Clear filters to browse all hosts.</p>}
      {active && <button className="reset" onClick={clear}><X size={16}/>Clear filters</button>}
      {!active && personal?.items.length>0 && <>
        <div className="personal-heading"><h2>For you</h2><a href="?account=preferences">Tune your picks</a></div>
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6" aria-label="For you">
          {personal.items.slice(0,3).map(item=><EventCard key={item.id} event={item}/>)}
        </section>
        <div className="personal-heading"><h2>Explore all events</h2></div>
      </>}
      <section aria-label="Events"  aria-busy={Boolean(busy)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
        {busy==='first' ? Array.from({length:6},(_,i)=><div className="skeleton" key={i}/>) :
          !error && page.items.map(item=><EventCard event={item} key={item.id}/>)}
      </section>
      <div role="status" className="text-center">
        {error ? <div className="empty">{error}<button onClick={()=>{more('');refresh(r=>r+1);}}><RotateCcw/>Refresh results</button></div> :
        !busy && !page.items.length && <div className="empty">No events match your search.<button onClick={clear}>Show all events</button></div>}
      </div>
      {!error && busy!=='first' && page.nextCursor &&
        <button className="more" disabled={Boolean(busy)} onClick={()=>more(page.nextCursor)}>{busy?'Loading…':'Load more events'}<ChevronDown size={17}/></button>}
      {!active && personal?.recent.length>0 && <>
        <div className="personal-heading"><h2>Recently viewed</h2><a href="?account=saved">Manage history</a></div>
        <div className="chips">{personal.recent.slice(0,6).map(item=><a className="recent-link" key={item.id} href={'?event='+item.id}>{item.title}</a>)}</div>
      </>}
      {!busy && !error && <footer>{page.items.length} shown · {page.source==='elasticsearch'?'Elasticsearch':'PostgreSQL'} · Cache {page.cache}</footer>}
    </main>
  </>;
}
class Boundary extends React.Component {
  state={failed:false};
  async componentDidCatch() {
    // Send an allowlisted screen name only. Never forward exceptions or URLs.
    try {
      const signal=AbortSignal.timeout(4000);
      const {csrfToken}=await (await fetch('/api/v1/csrf',{signal})).json();
      await fetch('/api/v1/telemetry/frontend',{method:'POST',signal,
        headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken},
        body:JSON.stringify({surface:hosting?'host':staff?'admin':eventId?'booking':'discover'})});
    } catch { /* The fallback still works offline. */ }
  }
  static getDerivedStateFromError() { return {failed:true}; }
  render() { return this.state.failed ? <p className="empty">This page could not be displayed. <a href="./">Restart search</a></p> : this.props.children; }
}
const Account=React.lazy(()=>import('../features/account/Account'));
const accountPage=new URLSearchParams(location.search).get('account');
const Studio = React.lazy(()=>import('../features/host/Studio'));
const hosting = new URLSearchParams(location.search).get('host')==='1';
const Admin = React.lazy(()=>import('../features/admin/Admin'));
const staff = new URLSearchParams(location.search).get('admin')==='1';
const Booking = React.lazy(()=>import('../features/seat-picker/Booking'));
const eventId = new URLSearchParams(location.search).get('event');
createRoot(document.getElementById('root')).render(<Boundary>
  {hosting ? <React.Suspense fallback={<p className="empty text-center">Opening host studio…</p>}><Studio/></React.Suspense> :
  staff ? <React.Suspense fallback={<p className="empty text-center">Opening workspace…</p>}><Admin/></React.Suspense> :
  accountPage ? <React.Suspense fallback={<p className="empty">Opening your account…</p>}><Account initial={accountPage}/></React.Suspense> :
  eventId ? <React.Suspense fallback={<p className="empty text-center">Loading seats…</p>}>
    <Booking eventId={eventId}/>
  </React.Suspense> : <Discover/>}
</Boundary>);
