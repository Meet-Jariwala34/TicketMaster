import React, { useEffect, useState } from 'react';
import { Ticket, Moon, Sun, ShieldCheck, LogOut, ChartColumn, Users, Building2, CalendarDays, ClipboardCheck, Tags, History, Activity } from 'lucide-react';
import { api, session } from '../seat-picker/api';
import { Finance } from './Finance';
import { Directory, Change } from './Directory';
import './admin.css';

const Monitoring=React.lazy(()=>import('./Monitoring'));
const sections = {
  reports:['Finances',ChartColumn,'finance'], users:['Users',Users,'support'],
  hosts:['Hosts',Building2,'support'], events:['Events',CalendarDays,'support'],
  tasks:['Tasks',ClipboardCheck,'support'], offers:['Offers',Tags], audit:['Audit log',History], monitoring:['Monitoring',Activity]
};
const messages = {
  FORBIDDEN:'Your role does not allow that action.', PROTECTED_ACCOUNT:'Staff accounts are protected.',
  INVALID_CODE:'Incorrect or expired code. Request a new code after five attempts.',
  ACTIVE_HOLDS:'A buyer has a live hold. Wait until checkout or expiry, then retry.',
  NOT_FOUND:'Record unavailable. Check the ID and try again.', INVALID_PERIOD:'Choose an inclusive range of 1 to 366 days.',
  INVALID_TRANSITION:'This action is no longer available. Refresh the list.',
  STALE_VERSION:'Another person changed this event. Refresh the list before editing.',
  ALREADY_EXISTS:'This email or offer code is already in use.', INVALID_OWNER:'Choose a different active owner.',
  OWNER_PROTECTED:'This user still owns a host account.', KEY_REUSED:'This key was already used. Check the audit log before adding a new entry.'
};

export default function Admin() {
  const [account,setAccount]=useState(null);
  const [until,unlock]=useState(0);
  const [sent,setSent]=useState(false);
  const [busy,working]=useState(false);
  const [issue,error]=useState('');
  const [notice,notify]=useState('');
  const [tab,select]=useState('');
  const [edit,change]=useState(null);
  const [revision,reload]=useState(0);
  const [dark,toggle]=useState(()=>localStorage.theme ? localStorage.theme==='dark' : matchMedia('(prefers-color-scheme: dark)').matches);
  const user=account?.user;
  const allowed=Object.keys(sections).filter(key=>user?.roles.includes('admin') || user?.roles.includes(sections[key][2]));
  const active=allowed.includes(tab)?tab:allowed[0];
  useEffect(()=>{
    document.title='Staff workspace · TicketMaster';
    session().then(setAccount).catch(()=>error('Could not reach the server. Reload to retry.'));
  },[]);
  useEffect(()=>{
    document.documentElement.classList.toggle('dark',dark);
    localStorage.theme=dark?'dark':'light';
  },[dark]);
  useEffect(()=>{
    if (!until) return;
    const timer=setTimeout(()=>lock('Verification expired. Request a fresh code.'),Math.max(0,until-Date.now()));
    return ()=>clearTimeout(timer);
  },[until]);

  function lock(text) {
    unlock(0); setSent(false); change(null); error(text); notify('');
  }
  function fail(e) {
    if (e.name==='AbortError') return;
    if (e.status===401 || e.code==='INVALID_CSRF') {
      lock('Please sign in again.');
      session().then(setAccount).catch(()=>error('Reload the page to continue.'));
    } else if (e.code==='STEP_UP_REQUIRED') lock('Verify your session again.');
    else error(messages[e.code] || (e.code?e.message:'Connection interrupted. Try again.'));
  }
  async function run(fn) {
    if (busy) return;
    working(true); error(''); notify('');
    try { await fn(); } catch (e) { fail(e); } finally { working(false); }
  }
  const submit=(path,data,method='POST',key)=>api(path,{method,data,csrf:account.csrf,key});
  function login(e) {
    e.preventDefault();
    const data=Object.fromEntries(new FormData(e.currentTarget));
    run(async()=>{
      if (data.name) {
        await submit('/users',data);
        notify('Buyer account created. Grant local staff access in your terminal, then sign in.');
      } else {
        await submit('/sessions',data);
        setAccount(await session());
      }
    });
  }
  function sendCode() {
    run(async()=>{await submit('/admin/challenge',{});setSent(true);notify('A code was sent to '+user.email+'.');});
  }
  function verify(e) {
    e.preventDefault();
    const code=new FormData(e.currentTarget).get('code');
    run(async()=>{const result=await submit('/admin/challenge/verify',{code});unlock(Date.parse(result.until));});
  }
  function save(path,data,method,key) {
    run(async()=>{
      const result=await submit('/admin/'+path,data,method,key);
      change(null); notify('Saved · '+result.status+' · '+result.id); reload(n=>n+1);
    });
  }
  function open(form) { error('');notify('');change(form); }
  return <div className="ops">
    <header><div className="wrap flex items-center justify-between">
      <a href="./" className="brand"><Ticket className="-rotate-12" size={30}/>TicketMaster</a>
      <div className="flex items-center gap-2">
        {user && <><span className="staff-name">{user.display_name}</span>
          <button aria-label="Sign out" title="Sign out" onClick={()=>run(async()=>{
            await submit('/sessions/current',undefined,'DELETE');lock('');setAccount(await session());
          })}><LogOut size={17}/></button></>}
        <button aria-label="Switch theme" onClick={()=>toggle(v=>!v)}>{dark?<Sun size={17}/>:<Moon size={17}/>}</button>
      </div>
    </div></header>
    <main className="wrap">
      {!until && <div className="gate panel">
        <span className="staff-tag"><ShieldCheck size={17}/>Staff access</span>
        <h1>{!user?'Sign in':!allowed.length?'Staff role required':sent?'Check your email':'Verify your identity'}</h1>
        {!account ? <p>Connecting…</p> : !user ? <Login login={login} busy={busy}/> :
          !allowed.length ? <p>This account can buy tickets. Sign out and switch to a staff account to continue.</p> :
          sent ? <form onSubmit={verify}>
            <label>One-time code<input name="code" inputMode="numeric" pattern="[0-9]{8}" autoComplete="one-time-code" required maxLength={8}/></label>
            <small>Use the newest eight digits within five minutes.</small>
            <button className="primary" disabled={busy}>Verify code</button>
            <button type="button" onClick={sendCode} disabled={busy}>Send another code</button>
          </form> : <><p>Confirm access to {user.email} to open this workspace.</p>
            <button className="primary" disabled={busy} onClick={sendCode}>Send code</button></>}
      </div>}
      {until>0 && <nav aria-label="Staff tools">{allowed.map(key=>{
        const [label,Icon]=sections[key];
        return <button key={key} aria-pressed={active===key} onClick={()=>{select(key);open(null);}}><Icon size={17}/>{label}</button>;
      })}</nav>}
      {!edit && issue && <p role="alert">{issue}</p>}
      {notice && <p role="status" className="notice">{notice}</p>}
      {until>0 && active && (active==='monitoring' ?
        <React.Suspense fallback={<p className="loading">Loading monitoring…</p>}><Monitoring fail={fail}/></React.Suspense> :
        active==='reports' ?
        <Finance revision={revision} open={user.roles.includes('admin')?open:null} fail={fail}/> :
        <Directory key={active} section={active} title={sections[active][0]} admin={user.roles.includes('admin')}
          fail={fail} open={open} revision={revision}/>)}
      {edit && <Change {...edit} busy={busy} issue={issue} save={save} close={()=>open(null)}/>}
    </main>
  </div>;
}

function Login({login,busy}) {
  const [create,toggle]=useState(false);
  return <form onSubmit={login}>
    {create && <label>Display name<input name="name" autoComplete="name" maxLength={120} required/></label>}
    <label>Email<input type="email" name="email" autoComplete="username" required/></label>
    <label>Password<input type="password" name="password" autoComplete={create?'new-password':'current-password'} minLength={create?12:1} maxLength={128} required/></label>
    {create && <small>Use at least 12 characters. New accounts have buyer access only.</small>}
    <button className="primary" disabled={busy}>{create?'Create account':'Sign in'}</button>
    <button type="button" disabled={busy} onClick={()=>toggle(v=>!v)}>{create?'Back to sign in':'Register a buyer account'}</button>
  </form>;
}
