import {currentTheme,applyTheme} from './theme';
import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { UserRound, Search, MapPin, SlidersHorizontal, ArrowDownWideNarrow, Moon, Sun, X, ArrowUpRight, Music2,
  Drama, Trophy, Clapperboard, Mic, LayoutGrid, ChevronDown, CalendarDays, IndianRupee, RotateCcw } from 'lucide-react';
import { api } from '../features/seat-picker/api';
import {Brand} from './Brand';
import {Skeleton,CardGridLoader} from './Skeleton';
import { EventCard, Spotlight } from '../features/discovery/EventCard';
import '@fontsource-variable/dm-sans';
import './style.css';
import './discover.css';

const demo=import.meta.env.VITE_PORTFOLIO==='1';
const Portfolio=demo?React.lazy(()=>import('./Portfolio').then(m=>({default:m.Portfolio}))):null;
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
  const [dark,toggle]=useState(currentTheme);
  const [page,update] = useState({items:[]});
  const [busy,load] = useState('first');
  const [error,fail] = useState('');
  const [retry,refresh] = useState(0);
  const [cursor,more] = useState('');
  const text = useRef([filters.q,filters.city]);
  const change = patch => { load('first');more(''); set(current=>({...current,...patch})); };
  const clear = () => { change(defaults); expand(false); };
  useEffect(()=>{
    applyTheme(dark);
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
    params.set('limit','8');
    fail('');
    load(cursor?'next':'first');
    if (!cursor) update({items:[]});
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
  const active=['q','hostId','city','category','date','max'].some(key=>filters[key]);
  const first=busy==='first';
  const featured=!active && !error && (first || page.items.length>0);
  const recommended=!active && personal?.items.length>0;
  return <div className="discover">
    <header>
      <div className="wrap topbar">
        <Brand/>
        <a href="?host=1" className="host-link">{demo?'Gate staff':'Become a host'}</a>
        <label className="search"><Search size={20}/>
          <input type="search" aria-label="Search events" maxLength={100} placeholder="Search events or artists"
            value={filters.q} onChange={e=>change({q:e.target.value})}/>
        </label>
        <label className="city"><MapPin size={18}/>
          <input aria-label="City" list="cities" placeholder="All cities" maxLength={100}
            value={filters.city} onChange={e=>change({city:e.target.value})}/>
          <datalist id="cities">{['Mumbai','Pune','Surat'].map(c=><option key={c}>{c}</option>)}</datalist>
        </label>
        <button className="mode" aria-label={dark?'Light mode':'Dark mode'} onClick={()=>toggle(!dark)}>{dark?<Sun/>:<Moon/>}</button>
        <a href="?account=1" aria-label="My account" className="account-link"><UserRound size={18}/><span>My account</span></a>
      </div>
      <div className="category-bar">
        <div className="wrap">
          <div className="category-links" role="group" aria-label="Categories">{categories.map(([id,label,Icon])=>
            <button key={id} aria-pressed={filters.category===id} onClick={()=>change({category:id})}><Icon size={17}/>{label}</button>)}</div>
          <a href="?host=1" className="host-link">{demo?'Gate staff':'Become a host'} <ArrowUpRight size={16}/></a>
        </div>
      </div>
    </header>
    <main className="wrap">
      <h1 className="sr-only">Discover events</h1>
      {featured && (first ? <Skeleton kind="banner" label="Loading featured events"/> : <Spotlight events={page.items}/>)}
      {recommended && <>
        <div className="personal-heading"><h2>For you</h2><a href="?account=preferences">Tune your picks</a></div>
        <section className="event-grid" aria-label="For you">
          {personal.items.slice(0,4).map(item=><EventCard key={item.id} event={item}/>)}
        </section>
      </>}
      <div className="result-heading">
        <h2>{active?'Event results':filters.sort==='soonest'?'Coming up':'Trending now'}</h2>
        {active && <button className="reset" onClick={clear}><X size={16}/>Clear filters</button>}
        <button className="filter" aria-expanded={extended} onClick={()=>expand(!extended)}><SlidersHorizontal size={17}/>Filters{(filters.max||filters.date)?' •':''}</button>
        <label className="sort"><ArrowDownWideNarrow size={17}/>
          <select aria-label="Sort events" value={filters.sort} onChange={e=>change({sort:e.target.value})}>
            <option value="trending">Trending</option><option value="soonest">Soonest</option>
          </select><ChevronDown size={15}/></label>
      </div>
      {extended && <div className="extra">
        <label><CalendarDays/>Local date<input aria-label="Local date" type="date" value={filters.date} onChange={e=>change({date:e.target.value})}/></label>
        <label><IndianRupee/>Max price<input aria-label="Maximum price in rupees" type="number" min="0" max="10000000" step="0.01" placeholder="Any" value={filters.max} onChange={e=>change({max:e.target.value})}/></label>
      </div>}
      {filters.hostId && <p className="muted mb-4">Showing events from one host. Clear filters to browse all hosts.</p>}
      <section aria-label="Events" aria-busy={Boolean(busy)}>
        {first ? <CardGridLoader/> : <div className="event-grid">{page.items.map(item=><EventCard event={item} key={item.id}/>)}</div>}
      </section>
      <div role="status" className="text-center">
        {error ? <div className="empty">{error}<button onClick={()=>{more('');refresh(r=>r+1);}}><RotateCcw/>Refresh results</button></div> :
        !busy && !page.items.length && <div className="empty">No events match your search.<button onClick={clear}>Show all events</button></div>}
      </div>
      {busy==='next' && <CardGridLoader/>}
      {!error && !busy && page.nextCursor &&
        <button className="more" onClick={()=>more(page.nextCursor)}>Load more events<ChevronDown size={17}/></button>}
      {!active && personal?.recent.length>0 && <>
        <div className="personal-heading"><h2>Recently viewed</h2><a href="?account=saved">Manage history</a></div>
        <div className="chips">{personal.recent.slice(0,6).map(item=><a className="recent-link" key={item.id} href={'?event='+item.id}>{item.title}</a>)}</div>
      </>}
    </main>
    <footer className="wrap"><Brand/><a href="?account=saved">Saved events</a><a href="?host=1">Host studio</a>{!demo && <a href="?admin=1">Staff sign in</a>}</footer>
  </div>;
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
const DemoAdmin=demo?React.lazy(()=>import('../features/admin/DemoAdmin')):null;
const Admin = React.lazy(()=>import('../features/admin/Admin'));
const staff = new URLSearchParams(location.search).get('admin')==='1';
const Booking = React.lazy(()=>import('../features/seat-picker/Booking'));
const eventId = new URLSearchParams(location.search).get('event');
const screen=hosting ? <Studio/> : staff ? (demo?<DemoAdmin/>:<Admin/>) : accountPage ? <Account initial={accountPage}/> :
  eventId ? <Booking eventId={eventId}/> : <Discover/>;
createRoot(document.getElementById('root')).render(<Boundary>
  <React.Suspense fallback={<Skeleton label="Loading tickets"/>}>
    {demo ? <Portfolio guest={!!(eventId||hosting||accountPage)}>{screen}</Portfolio> : screen}
  </React.Suspense>
</Boundary>);
