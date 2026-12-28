import {Skeleton} from '../../app/Skeleton';
import {Brand} from '../../app/Brand';
import React,{useState,useEffect} from 'react';
import {ArrowLeft,Ticket,UserRound,Heart,SlidersHorizontal,ShieldCheck,LogOut,Camera,Check,Monitor,ArrowUpRight} from 'lucide-react';
import {api,session} from '../seat-picker/api';
import {SignIn,History} from '../seat-picker/Account';
import {photo} from '../discovery/EventCard';
import '../seat-picker/booking.css';
import './account.css';

const root='/me/account';
const sections=[
  ['profile','My profile',UserRound],['preferences','Preferences',SlidersHorizontal],
  ['saved','Saved & recent',Heart],['security','Security',ShieldCheck]
];
function problem(error) {
  return error.status ? error.message : 'Could not connect. Please try again.';
}
export default function Account({initial}) {
  const [auth,connect]=useState(null);
  const [error,fail]=useState('');
  useEffect(()=>{
    document.title='My account · TicketMaster';
    session().then(connect).catch(e=>fail(problem(e)));
  },[]);
  return <div className="booking customer">
    <header><div className="wrap flex items-center justify-between">
      <Brand/>
      <a href="./" className="account-link"><ArrowLeft size={16}/>Discover</a>
    </div></header>
    {error ? <p role="alert" className="empty">{error}</p> : !auth ? <Skeleton kind="panel" label="Opening your account"/> :
      !auth.user ? <SignIn accountPage csrf={auth.csrf} connected={connect} close={()=>location.replace('./')}/> :
      <Settings auth={auth} initial={initial}/>}
  </div>;
}

function Settings({auth,initial}) {
  const [section,select]=useState(sections.some(([key])=>key===initial)?initial:'profile');
  const [profile,update]=useState(null);
  const [orders,open]=useState(false);
  const [busy,wait]=useState(false);
  const [error,fail]=useState('');
  const [notice,tell]=useState('');
  const [photoVersion,bump]=useState(0);
  const [dirty,mark]=useState(false);
  const request=(path,method,data)=>api(root+path,{method,data,csrf:auth.csrf});
  function change(key,value){
    update(p=>({...p,[key]:value}));
    mark(true);
    tell('');
  }
  async function perform(work,success=''){
    if (busy) return;
    wait(true); fail(''); tell('');
    try {await work();tell(success);}
    catch(e){fail(problem(e));}
    finally {wait(false);}
  }
  useEffect(()=>{
    api(root).then(update).catch(e=>fail(problem(e)));
  },[]);
  useEffect(()=>{
    if(!dirty) return;
    const warn=e=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[dirty]);
  if (!profile) return error?<p role="alert" className="empty">{error}</p>:<Skeleton kind="panel" label="Loading profile"/>;
  function save(e){
    e.preventDefault();
    const {email,hasPhoto,...data}=profile;
    perform(async()=>{
      const saved=await request('','PUT',data);
      update(saved);mark(false);
    },'Changes saved.');
  }
  async function photo(file) {
    await perform(async()=>{
      if (file) {
        if (!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>2097152)
          throw Object.assign(Error('Choose a JPEG, PNG or WebP up to 2 MB.'),{status:415});
        const response=await fetch('/api/v1'+root+'/photo',{method:'PUT',body:file,
          signal:AbortSignal.timeout(10000),headers:{'X-CSRF-Token':auth.csrf}});
        if(!response.ok) throw Object.assign(Error(response.status===415?'Choose a valid still image up to 16 megapixels.':'Photo upload failed. Please try again.'),{status:response.status});
      } else await request('/photo','DELETE');
      bump(n=>n+1);
      update(p=>({...p,hasPhoto:!!file}));
    },file?'Photo updated.':'Photo removed.');
  }
  function go(key) {
    if(dirty && (key==='security'||key==='saved')){fail('Save your changes before leaving settings.');return;}
    history.replaceState(null,'','?account='+key);
    select(key);fail('');tell('');
  }
  const editing=['profile','preferences'].includes(section);
  return <main className="wrap account-layout">
    <aside>
      <h1>My account</h1>
      <nav aria-label="Account">
        {sections.map(([key,title,Icon])=><button type="button" key={key} disabled={busy}
          aria-current={key===section?'page':undefined} onClick={()=>go(key)}><Icon/>{title}</button>)}
        <button onClick={()=>open(true)}><Ticket/>My bookings</button>
        <button disabled={busy||dirty} onClick={()=>perform(async()=>{
          await api('/sessions/current',{method:'DELETE',csrf:auth.csrf});
          location.replace('./');
        })}><LogOut/>Sign out</button>
      </nav>
    </aside>
    <div className="account-content">
      {error && <p className="warning" role="alert">{error}</p>}
      {editing ? <form onSubmit={save}>
        <fieldset disabled={busy}>
          {section==='profile' ? <section>
            <h2>Personal details</h2>
            <p>Your contact details and photo are private.</p>
            <div className="photo-row">
              {profile.hasPhoto ? <img src={'/api/v1'+root+'/photo?v='+photoVersion} width="78" height="78" alt="Profile"/> :
                <span aria-hidden="true">{profile.name.trim().slice(0,1).toUpperCase()||'?'}</span>}
              <div><div className="flex gap-4 flex-wrap items-center">
                <label className="photo-picker"><Camera size={17}/>Upload photo
                  <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" onChange={e=>{
                    const file=e.target.files[0];if(file)photo(file);e.target.value='';
                  }}/>
                </label>
                {profile.hasPhoto && <button type="button" className="link" onClick={()=>photo(null)}>Remove</button>}
              </div><p>JPG, PNG or WebP · Up to 2 MB</p></div>
            </div>
            <div className="profile-fields">
              <label>Display name<input value={profile.name} onChange={e=>change('name',e.target.value)} autoComplete="name" required pattern=".*\S.*" maxLength={120}/></label>
              <label>Email<input type="email" readOnly value={profile.email}/></label>
              <label>Phone number<input type="tel" autoComplete="tel" placeholder="+919876543210" pattern="[+][1-9][0-9]{6,14}" title="Include the country code without spaces" value={profile.phone} onChange={e=>change('phone',e.target.value)}/></label>
              <label>Birthday<input type="date" min="1900-01-01" max={new Date().toISOString().slice(0,10)} value={profile.birthday} onChange={e=>change('birthday',e.target.value)}/></label>
              <label>Preferred city<input placeholder="e.g. Surat" maxLength={100} value={profile.city} onChange={e=>change('city',e.target.value)}/></label>
              <label className="col-span-full">About me<textarea placeholder="What do you enjoy?" rows={3} value={profile.bio} maxLength={2000} onChange={e=>change('bio',e.target.value)}/></label>
            </div>
          </section> : <Preferences profile={profile} change={change}/>}
        </fieldset>
        <div className={dirty?"save-row editing":"save-row"}>
          <span role="status">{notice || (dirty?'Unsaved changes':'')}</span>
          <button className="save-action" disabled={!dirty||busy}><Check size={18}/>Save changes</button>
        </div>
      </form> : section==='saved' ? <Library auth={auth} enabled={profile.remember}/> :
        <Security request={request} perform={perform} busy={busy}/>}
    </div>
    {orders && <History close={()=>open(false)}/>}
  </main>;
}

const groups=[
  ['interests','Interests',['Concert','Sports','Comedy','Theatre','Film']],
  ['genres','Genres',['Pop','Rock','Classical','Jazz','Drama','Action','Romance','Thriller','Cricket','Football']],
  ['languages','Languages',['Hindi','English','Gujarati','Marathi','Tamil','Telugu','Kannada','Malayalam','Punjabi']]
];
function Preferences({profile,change}) {
  function toggle(key,label,hint){
    return <label className="setting-row">
      <span>{label}<small>{hint}</small></span>
      <input type="checkbox" role="switch" checked={profile[key]} onChange={e=>change(key,e.target.checked)}/>
    </label>;
  }
  return <>
    <section>
      <h2>Your preferences</h2>
      {toggle('personalized','Personalized recommendations','Use interests, city, past bookings and any saved browsing history to rank shows on Discover.')}
      {groups.map(([key,title,values])=><fieldset className="choices" key={key}>
        <legend>{title}</legend>
        <div className="chips">{values.map(label=>{
          const id=label.toLowerCase(),list=profile[key],on=list.includes(id);
          return <button type="button" key={id} aria-pressed={on}
            onClick={()=>change(key,on?list.filter(v=>v!==id):[...list,id])}>
            {on && <Check size={15}/>}{label}</button>;
        })}</div>
      </fieldset>)}
    </section>
    <section>
      <h2>Privacy & notifications</h2>
      {toggle('remember','Recently viewed events','Keep up to 12 events. Turning this off and saving clears your history.')}
      {toggle('reminders','Show reminders','Email reminders for upcoming bookings.')}
      {toggle('offers','Offers & announcements','Email updates about offers and new releases.')}
      <p>These email preferences are saved for future delivery. Security emails are always enabled.</p>
    </section>
  </>;
}

function Library({auth,enabled}) {
  const [saved,save]=useState([]);
  const [recent,set]=useState([]);
  const [cursor,more]=useState(null);
  const [busy,wait]=useState(true);
  const [error,fail]=useState('');
  async function run(work){
    wait(true);fail('');
    try {await work();} catch(e){fail(problem(e));} finally{wait(false);}
  }
  async function page(next) {
    const data=await api('/me/favorites?limit=10'+(next?'&cursor='+next:''));
    save(prev=>[...prev,...data.items]);more(data.nextCursor);
  }
  useEffect(()=>{
    run(()=>Promise.all([page(),api(root+'/feed').then(data=>set(data.recent))]));
  },[]);
  const remove=path=>api(path,{method:'DELETE',csrf:auth.csrf});
  function row(event,favorite) {
    return <div className="library-item" key={event.id}>
      <a href={'?event='+event.id}><img src={photo(event)} loading="lazy" width="82" height="52" alt=""/><span>{event.title}<small>{event.category}</small></span></a>
      {favorite ? <button className="link" disabled={busy} aria-label={'Remove '+event.title} onClick={()=>run(async()=>{
        await remove('/me/favorites/'+event.id);save(items=>items.filter(e=>e.id!==event.id));
      })}>Remove</button> : <ArrowUpRight size={18}/>}
    </div>;
  }
  return <>
    {error && <p role="alert">{error}</p>}
    <section><h2>Saved events</h2>
      {saved.map(event=>row(event,true))}
      {!busy && !saved.length && <p>Choose “Save event” on a show page to keep it here.</p>}
      {busy && <Skeleton label="Updating events"/>}
      {cursor && <button className="link" disabled={busy} onClick={()=>run(()=>page(cursor))}>Load more</button>}
    </section>
    <section><h2>Recently viewed</h2>
      {recent.map(event=>row(event,false))}
      {!busy && !recent.length && <p>{enabled?'Shows you visit will appear here.':'Turn on recently viewed events in Preferences to keep a history.'}</p>}
      {recent.length>0 && <button className="link" disabled={busy} onClick={()=>run(async()=>{
        await remove(root+'/recent');set([]);
      })}>Clear history</button>}
    </section>
  </>;
}

function Security({request,perform,busy}) {
  const [items,set]=useState([]);
  useEffect(()=>{perform(async()=>set((await request('/sessions')).items));},[]);
  function close(e) {
    e.preventDefault();
    const data=Object.fromEntries(new FormData(e.currentTarget));
    perform(async()=>{await request('','DELETE',data);location.replace('./');});
  }
  return <>
    <section><h2>Active sessions</h2>
      <p>Sign out of any session you do not recognize.</p>
      {items.map(s=><div className="setting-row" key={s.id}>
        <Monitor size={20}/><span className="flex-1">{s.current?'This session':'Other session'}
          <small>Started {new Date(s.created).toLocaleString()} · Expires {new Date(s.expires).toLocaleDateString()}</small>
        </span>
        {!s.current && <button className="link" disabled={busy} onClick={()=>perform(async()=>{
          set((await request('/sessions/'+s.id,'DELETE')).items);
        })}>Revoke</button>}
      </div>)}
    </section>
    <section><details>
      <summary>Delete account</summary>
      <p>This permanently removes your profile, favorites, reviews and login. Financial and audit records are retained. Accounts with upcoming bookings, active holds, unsettled payments or team access cannot be deleted here.</p>
      <form onSubmit={close} className="profile-fields mt-5">
        <label>Current password<input name="password" type="password" autoComplete="current-password" maxLength={128} required/></label>
        <label>Type DELETE to confirm<input name="confirm" required pattern="DELETE"/></label>
        <button className="remove-account" disabled={busy}>Permanently delete account</button>
      </form>
    </details></section>
  </>;
}
