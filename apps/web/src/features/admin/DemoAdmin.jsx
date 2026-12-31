import React,{useEffect,useState} from 'react';
import {ArrowRight,ShieldCheck,LogOut,RefreshCw} from 'lucide-react';
import {Brand} from '../../app/Brand';
import {Skeleton} from '../../app/Skeleton';
import {api,money} from '../seat-picker/api';
import './demo-admin.css';

const amount=value=>money('INR',value);
const path='/demo/admin/';
export default function DemoAdmin(){
  const [report,setReport]=useState();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [revision,reload]=useState(0);
  const [tab,select]=useState('Events');
  useEffect(()=>{
    document.title='Admin demo · TicketMaster';
    const controller=new AbortController();
    let timer;
    async function read(){
      try {
        const data=await api(path+'report',{signal:controller.signal});
        if(controller.signal.aborted) return;
        setReport(data);
        setError('');
        timer=setTimeout(read,15000);
      } catch(e) {
        if(controller.signal.aborted) return;
        if(e.status===401) setReport(null);
        else setError('Unable to load the report. Refresh to try again.');
      }
    }
    read();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[revision]);
  async function submit(e){
    e.preventDefault();
    const data=report?{}:Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);setError('');
    try{
      const {csrfToken}=await api('/csrf');
      await api(path+(report?'logout':'login'),{method:'POST',csrf:csrfToken,data});
      setReport(undefined);
      reload(n=>n+1);
    } catch(e){
      setError(e.status===429?'Please wait a minute before trying again.':'Could not change session. Please retry.');
    } finally {setBusy(false);}
  }
  const hosts=[...new Set(report?.events.map(e=>e.host))];
  return <div className="demo-admin">
    <header><div className="wrap"><Brand/><a href="./">Browse events</a>
      {report && <button onClick={submit} disabled={busy}><LogOut size={16}/>Sign out</button>}
    </div></header>
    <main className="wrap">
      {error && <div role="alert">{error} <button onClick={()=>reload(n=>n+1)}>Refresh</button></div>}
      {report===undefined ? !error && <Skeleton label="Loading admin workspace"/> :
      !report ? <form onSubmit={submit}>
        <ShieldCheck size={36} color="var(--accent)"/>
        <h1>Admin sign in</h1>
        <p>Explore sales, hosts and check-ins with the shared demo account. No email code required.</p>
        <label>Demo email<input name="email" readOnly value="admin@example.test"/></label>
        <label>Demo password<input name="password" readOnly value="TicketDemo17"/></label>
        <button disabled={busy}>{busy?'Signing in…':'Sign in as demo admin'}<ArrowRight size={18}/></button>
        <small>Read-only access for 30 minutes</small>
      </form> : <>
        <div className="da-line"><h1>Admin overview</h1>
          <button onClick={()=>reload(n=>n+1)}><RefreshCw size={16}/>Refresh</button></div>
        <p>Read-only demo · Shared activity updates every 15 seconds</p>
        <dl>{[['Tickets issued',report.issued],['Checked in',report.admitted],['Host earnings',amount(report.earnings)],['Platform profit',amount(report.profit)]].map(([label,value])=>
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <p>Platform profit includes {amount(report.commission)} in commission minus {amount(report.coupon)} in coupons.</p>
        <nav aria-label="Admin reports">{['Events','Hosts','Transactions'].map(t=>
          <button key={t} aria-pressed={tab===t} onClick={()=>select(t)}>{t}</button>)}</nav>
        {tab==='Events' && <Report columns={['Event','Host','Tickets','Checked in']} rows={report.events.map(e=>[e.title,e.host,e.issued,e.admitted])}/>}
        {tab==='Hosts' && <Report columns={['Verified host','Published events','Tickets','Checked in']} rows={hosts.map(host=>{
          const events=report.events.filter(e=>e.host===host);
          return [host,events.length,events.reduce((n,e)=>n+Number(e.issued),0),events.reduce((n,e)=>n+Number(e.admitted),0)];
        })}/>}
        {tab==='Transactions' && (report.sales.length ? <>
          <p>Latest 25 transactions · Times shown in your time zone</p>
          <Report columns={['Date','Event','Seats','Face value','Commission','Coupon','Host earnings','Profit']}
            rows={report.sales.map(s=>[new Date(s.created_at).toLocaleString(),s.title+(s.reversal?' (refund)':''),s.seats,...[s.face,s.commission,s.coupon,s.earnings,s.profit].map(amount)])}/>
        </> : <p>No transactions yet. <a href="./">Book a demo ticket</a> to see the commission split.</p>)}
      </>}
    </main>
  </div>;
}
function Report({columns,rows}){
  return <div className="da-table" tabIndex={0}><table><thead><tr>{columns.map(c=><th key={c}>{c}</th>)}</tr></thead>
    <tbody>{rows.map((row,i)=><tr key={i}>{row.map((value,j)=><td key={j}>{value}</td>)}</tr>)}</tbody></table></div>;
}
