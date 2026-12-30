import {Brand} from '../../app/Brand';
import {currentTheme,applyTheme} from '../../app/theme';
import React, { useEffect, useState } from 'react';
import { LayoutDashboard, CalendarDays, Landmark, ChartNoAxesCombined, Users, Settings,
  Moon, Sun, RotateCw, LogOut, Plus, ArrowUpRight, ArrowRight } from 'lucide-react';
import { api, session } from '../seat-picker/api';
import { StudioContext, allPages, explain, fields, useStudio, Loading, Tag, Heading, Save, Page } from './shared';
import { Overview, Sales } from './Reports';
import { Events, EventDetail, Draft } from './Events';
import { Venues, VenueForm } from './Venues';
import './studio.css';
const Admission=React.lazy(()=>import('./Admission'));

const menu=[
  ['home','Overview',LayoutDashboard],['events','Events',CalendarDays],['venues','Venues',Landmark],
  ['sales','Sales',ChartNoAxesCombined],['team','Team',Users],['settings','Profile',Settings]
];
const current=()=>location.hash.slice(1) || 'home';
const requested=new URLSearchParams(location.search).get('org');
function choose(id) {
  location.assign('?host=1&org='+id);
}
export default function Studio() {
  const [account,connect]=useState();
  const [hosts,setHosts]=useState([]);
  const [route,navigate]=useState(current);
  const [dark,toggle]=useState(currentTheme);
  const [busy,working]=useState(false);
  const [error,warn]=useState('');
  const [note,notice]=useState('');
  const [revision,refresh]=useState(0);
  const host=hosts.find(h=>h.id===requested) || (!requested && hosts[0]);
  const owner=host?.role==='owner', edit=owner||host?.role==='editor', finance=owner||host?.role==='finance';
  const base=host && '/hosts/'+host.id;
  const [view,id]=route.split('/');
  const invalidId=['event','edit','hall','entry'].includes(view) && !/^[a-f0-9-]{36}$/i.test(id || '');
  useEffect(()=>{
    document.title='Host studio · TicketMaster';
    function change(){navigate(current());warn('');notice('');window.scrollTo(0,0);}
    window.addEventListener('hashchange',change);
    return ()=>window.removeEventListener('hashchange',change);
  },[]);
  useEffect(()=>{
    applyTheme(dark);
  },[dark]);
  useEffect(()=>{
    const c=new AbortController();
    async function init() {
      const auth=await session();
      const list=auth.user?await allPages('/me/hosts',c.signal):[];
      if(!c.signal.aborted){setHosts(list);connect(auth);}
    }
    init().catch(e=>{if(!c.signal.aborted) fail(e);});
    return ()=>c.abort();
  },[revision]);
  function fail(e) {
    if(e.status===401 || e.code==='INVALID_CSRF') {
      setHosts([]);connect(undefined);refresh(v=>v+1);
    }
    warn(explain(e));
    window.scrollTo(0,0);
  }
  async function run(fn) {
    if(busy) return;
    working(true);warn('');notice('');
    try { await fn(); } catch(e) {fail(e);} finally { working(false); }
  }
  const send=(path,data,method='POST')=>api(path,{csrf:account.csrf,method,data});
  function mutate(path,data,method,message,next) {
    run(async()=>{
      const result=await send(path,data,method);
      notice(message);
      refresh(v=>v+1);
      if(next) next(result);
      window.scrollTo(0,0);
    });
  }
  const reload=()=>{warn('');notice('');refresh(v=>v+1);};
  const permissions={entry:owner||host?.role==='gate',sales:finance,team:owner,new:edit,edit,venue:edit,hall:edit};
  const selected=({entry:'events',new:'events',edit:'events',event:'events',venue:'venues',hall:'venues'})[view]||view;
  const pages={home:<Overview/>,sales:<Sales/>,team:<Team/>,settings:<Profile/>,events:<Events/>,
    entry:<React.Suspense fallback={<Loading/>}><Admission id={id}/></React.Suspense>,
    event:<EventDetail id={id}/>,new:<Draft/>,edit:<Draft key={id} id={id}/>,venues:<Venues/>,venue:<VenueForm/>,hall:<VenueForm venueId={id}/>};
  return <StudioContext.Provider value={{host,account,owner,edit,finance,base,busy,revision,fail,run,send,mutate,reload}}>
    <div className="studio">
      <header><div className="hs-frame hs-line">
        <Brand/>
        <span className="hs-wordmark">Host studio</span>
        <div className="hs-tools">
          <button title="Refresh" aria-label="Refresh" onClick={reload}><RotateCw/></button>
          <button title="Switch theme" aria-label="Switch theme" onClick={()=>toggle(!dark)}>{dark?<Sun/>:<Moon/>}</button>
          {account?.user && <button aria-label="Sign out" title="Sign out" disabled={busy} onClick={()=>run(async()=>{
            await send('/sessions/current',undefined,'DELETE');location.assign('?host=1');
          })}><LogOut/></button>}
        </div>
      </div></header>
      <div className={'hs-frame '+(host?'hs-layout':'hs-entry')}>
        {host && <aside>
          <label className="hs-select">Workspace
            <select aria-label="Workspace" value={host.id} onChange={e=>e.target.value==='new'?location.hash='register':choose(e.target.value)}>
              {hosts.map(h=><option value={h.id} key={h.id}>{h.name}</option>)}
              <option value="new">+ Add another host</option>
            </select>
          </label>
          <div className="hs-role"><Tag value={host.status}/><span>{host.role}</span></div>
          <nav aria-label="Host studio">{menu.filter(([key])=>permissions[key]!==false).map(([key,label,Icon])=>
            <a key={key} href={'#'+key} aria-current={selected===key?'page':undefined}><Icon/>{label}</a>)}</nav>
          <a className="hs-browse" href="./">Browse tickets <ArrowUpRight/></a>
        </aside>}
        <main>
          {error && <p className="hs-error" role="alert">{error}</p>}
          {note && <p className="hs-info" role="status">{note}</p>}
          {!account ? <Loading failed={!!error}/> : !account.user ? <Login/> :
            view==='register' || !hosts.length ? <Register/> :
            !host ? <div className="hs-box">Workspace unavailable. <a href="?host=1">View your hosts</a></div> :
            host.status==='suspended'?<p className="hs-box">This organization is suspended. Contact support.</p> :
            invalidId || permissions[view]===false || !Object.hasOwn(pages,view) ? <a href="#home">Return to overview</a> :
            <React.Fragment key={route}>{pages[view]}</React.Fragment>}
        </main>
      </div>
    </div>
  </StudioContext.Provider>;
}

function Login() {
  const [create,set]=useState(false);
  const {run,send,reload}=useStudio();
  function submit(e) {
    e.preventDefault();
    const data=fields(e);
    run(async()=>{
      if(create) await send('/users',data);
      await send('/sessions',{email:data.email,password:data.password});
      reload();
    });
  }
  return <section className="hs-box hs-login">
    <span className="hs-kicker">Host studio</span><h1>{create?'Create an account':'Welcome to Host studio'}</h1>
    <p>Use your TicketMaster account to create an organization or manage your shows.</p>
    <form onSubmit={submit}>
      {create && <label>Your name<input required name="name" autoComplete="name" maxLength={120}/></label>}
      <label>Email<input type="email" required name="email" autoComplete="username"/></label>
      <label>Password<input type="password" required name="password" minLength={create?12:1} maxLength={128}
        autoComplete={create?'new-password':'current-password'}/></label>
      {create && <p>Use at least 12 characters.</p>}
      <Save>{create?'Create account':'Sign in'}</Save>
      <button type="button" onClick={()=>set(!create)}>{create?'Back to sign in':'Create a TicketMaster account'} <ArrowRight/></button>
    </form>
  </section>;
}
function Register() {
  const {run,send,account}=useStudio();
  function submit(e) {
    e.preventDefault();
    const data=fields(e);
    run(async()=>choose((await send('/hosts',data)).id));
  }
  return <section className="hs-box hs-login">
    <span className="hs-kicker">Become a host</span><h1>Set up your workspace</h1>
    <p>Signed in as {account.user.email}. Create venues and drafts right away. An administrator verifies your organization before you publish.</p>
    <form onSubmit={submit}>
      <label>Host name<input required name="name" maxLength={160}/></label>
      <label>Host type<select name="kind"><option value="organization">Organization</option><option value="individual">Individual</option></select></label>
      <label>About<textarea name="bio" maxLength={2000}/></label>
      <Save>Create host</Save>
    </form>
    <p>Your user ID for joining another team</p><code>{account.user.id}</code>
  </section>;
}

function Profile() {
  const {base,host,owner,account,mutate}=useStudio();
  return <><Heading title={host.name}><Tag value={host.status}/></Heading><section className="hs-box">
    <h2>Organization profile</h2><p>Host ID</p><code>{host.id}</code><p>Your user ID</p><code>{account.user.id}</code>
    <form onSubmit={e=>{e.preventDefault();mutate(base,fields(e),'PATCH','Profile saved.');}}>
      <label>About<textarea name="bio" defaultValue={host.bio} readOnly={!owner} maxLength={2000}/></label>
      {owner && <Save>Save profile</Save>}
    </form>
    <a href="#register"><Plus/>Add another host</a>
  </section></>;
}

function Team() {
  const {base,mutate,busy}=useStudio();
  const path=base+'/members';
  const roles=<><option value="viewer">Viewer</option><option value="gate">Gate staff</option><option value="editor">Editor</option><option value="finance">Finance</option></>;
  return <><Heading title="Team members"/><section className="hs-box"><h2>Add a member</h2>
    <p>Ask the member for their user ID from Host studio. Gate staff can view events and check in tickets across this organization. Editors can manage drafts and venues. Finance members can view sales and bookings.</p>
    <form className="hs-inline" onSubmit={e=>{
      e.preventDefault(); const {id,role}=fields(e);
      mutate(path+'/'+id.trim(),{role},'PUT','Membership saved.',()=>e.target.reset());
    }}>
      <label>User ID<input required name="id" pattern="[a-fA-F0-9\\-]{36}" maxLength={36}/></label>
      <label>Role<select name="role">{roles}</select></label><Save>Add member</Save>
    </form>
  </section>
  <section className="hs-box"><h2>Access</h2>
    <Page path={path} empty="No team members found.">{m=><div className="hs-line hs-item" key={m.userId}>
      <div><strong>{m.name}</strong><small>{m.userId}</small></div>
      {m.role==='owner'?<Tag value="owner"/>:<div className="hs-actions">
        <select aria-label={'Role for '+m.name} disabled={busy} value={m.role} onChange={e=>mutate(path+'/'+m.userId,{role:e.target.value},'PUT','Role updated.')}>{roles}</select>
        <button disabled={busy} onClick={()=>confirm('Remove '+m.name+' from this team?') && mutate(path+'/'+m.userId,undefined,'DELETE','Member removed.')}>Remove</button>
      </div>}
    </div>}</Page>
  </section></>;
}
