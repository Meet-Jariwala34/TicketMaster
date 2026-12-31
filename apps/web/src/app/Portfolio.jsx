import React,{useEffect,useState} from 'react';
import {api,session,money} from '../features/seat-picker/api';
import {ChartColumn,ChevronDown,ShieldCheck} from 'lucide-react';
import './portfolio.css';

export function Portfolio({guest,children}) {
  const [ready,setReady]=useState(!guest);
  const [failed,setFailed]=useState(false);
  const [open,setOpen]=useState(false);
  const [stats,setStats]=useState(null);
  useEffect(()=>{
    if (!guest) return;
    async function enter(){
      const {user,csrf}=await session();
      if (!user) await api('/demo/guest',{method:'POST',csrf,data:{}});
      setReady(true);
    }
    enter().catch(()=>setFailed(true));
  },[guest]);
  useEffect(()=>{
    if (!open) return;
    const controller=new AbortController();
    let timer;
    async function refresh(){
      try {setStats(await api('/demo/totals',{signal:controller.signal}));}
      catch {setStats(null);}
      if (!controller.signal.aborted) timer=setTimeout(refresh,5000);
    }
    refresh();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[open]);
  return <>
    <aside className="portfolio">
      <div className="wrap">
        <span><b>Portfolio demo</b> · No real charges · Resets on restart</span>
        <nav aria-label="Demo tools"><button onClick={()=>setOpen(!open)} aria-expanded={open}><ChartColumn size={16}/>Live dashboard<ChevronDown size={16}/></button>
          <a href="?admin=1"><ShieldCheck size={16}/>Admin</a>
        </nav>
      </div>
      {open && <section className="wrap">
        {stats ? <dl>{[['Tickets issued',stats.issued],['Checked in',stats.admitted],
          ['Host earnings',money('INR',stats.earnings)],['Platform profit',money('INR',stats.profit)]].map(([label,value])=>
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : <p>Fetching demo totals…</p>}
        <p>Shared demo totals refresh every 5 seconds. Choose an event to start a guest session. Book a seat, approve the test payment and open the scanner on your ticket.</p>
      </section>}
    </aside>
    {ready ? children : <p className="empty" role="status">{failed ? <>Unable to start the demo. <a href="./">Return to events</a> and retry in a minute.</> : 'Preparing your guest session…'}</p>}
  </>;
}
