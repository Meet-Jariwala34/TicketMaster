import {Skeleton} from '../../app/Skeleton';
import React, { useEffect, useRef, useState } from 'react';
import { Plus, Search, X, ChevronLeft, ChevronRight } from 'lucide-react';
import { api } from '../seat-picker/api';

const singular={users:'user',hosts:'host',events:'event',tasks:'task',offers:'offer',entries:'ledger entry'};
const labels={rename:'Rename',restore:'Restore',close:'Close account',suspend:'Suspend',archive:'Archive',
  verify:'Verify',done:'Complete',cancelled:'Cancel task',pause:'Pause sales',resume:'Resume sales'};
const hint={
  users:'Create a buyer account. The account holder sets their password by requesting a reset email.',
  hosts:'The owner must already have an active account. New hosts await verification.',
  events:'The host can add showtimes and publish this draft in the host studio.',
  offers:'The platform funds the entire coupon. Host earnings are unchanged. Leave Event ID blank for all events.',
  entries:'Commission and coupons are automatic. Record only additional fees or costs. This permanent entry affects reports only.'
};
function actions(section,row) {
  if (section==='users' && row.status!=='closed' && !row.roles.some(role=>role!=='buyer'))
    return ['rename',row.status==='active'?'suspend':'restore','close'];
  if (section==='hosts') return ['rename',{pending:'verify',verified:'suspend',suspended:'restore'}[row.status]];
  if (section==='tasks' && row.status==='open') return ['done','cancelled'];
  if (section==='events' && row.status==='draft') return ['rename','archive'];
  if (section==='events' && row.status==='published') return [row.selling>0 && 'pause',row.paused>0 && 'resume'].filter(Boolean);
  return [];
}
const when=value=>new Date(value).toLocaleString();
function description(section,row) {
  switch (section) {
    case 'users':return [row.email,...row.roles].join(' · ');
    case 'hosts':return row.kind;
    case 'events':return [row.host,row.category,'v'+row.version,row.selling+' on sale',row.paused+' paused'].join(' · ');
    case 'tasks':return [row.assignee,row.dueAt && 'Due '+when(row.dueAt)].filter(Boolean).join(' · ');
    case 'offers':return [row.discountBps/100+'%',row.event || 'All events',when(row.startsAt)+' – '+when(row.endsAt)].join(' · ');
    case 'audit':return when(row.createdAt)+' · '+row.reason;
  }
}

export function Directory({section,title,admin,open,fail,revision}) {
  const [search,type]=useState('');
  const [query,filter]=useState('');
  const [stack,move]=useState([]);
  const [page,show]=useState(null);
  const [busy,loading]=useState(true);
  const editable=section!=='audit' && (admin || section==='tasks');
  useEffect(()=>{
    if (search.trim()===query) return;
    const timer=setTimeout(()=>{filter(search.trim());move([]);},300);
    return ()=>clearTimeout(timer);
  },[search,query]);
  useEffect(()=>{
    const controller=new AbortController();
    const params=new URLSearchParams({limit:12});
    if (query) params.set('q',query);
    if (stack.length) params.set('cursor',stack.at(-1));
    loading(true);show(null);
    api('/admin/'+section+'?'+params,{signal:controller.signal})
      .then(result=>{if (!controller.signal.aborted) show(result);})
      .catch(fail).finally(()=>{if (!controller.signal.aborted) loading(false);});
    return ()=>controller.abort();
  },[section,query,stack,revision]);
  return <>
    <div className="row heading"><div><span className="local">Operations</span><h1>{title}</h1></div>
      {editable && <button className="primary" onClick={()=>open({section})}><Plus size={18}/>Add {singular[section]}</button>}
    </div>
    {section==='offers' && <p>{hint.offers}</p>}
    <div className="panel directory">
      <label className="lookup"><Search size={17}/><input value={search} onChange={e=>type(e.target.value)}
        placeholder={'Search '+title.toLowerCase()} aria-label={'Search '+title.toLowerCase()} type="search" maxLength={120}/></label>
      {busy ? <Skeleton label="Loading records"/> : page &&
        (!page.items.length ? <p className="quiet">No records found. {query && 'Try a different search.'}</p> :
          <ul>{page.items.map(row=><li key={row.id}>
            <div className="record"><div className="flex items-center flex-wrap gap-2"><h3>{row.name}</h3><span className="staff-tag">{row.status}</span></div>
              <p>{description(section,row)}</p>
              {section==='audit'? <small>Target {row.targetId} · Actor {row.actorId || 'Local provisioning'}</small>:<small>{row.id}</small>}
            </div>
            {editable && <div className="actions">{actions(section,row).map(action=>
              <button className="secondary" key={action} onClick={()=>open({section,row,action})}>{labels[action]}</button>)}</div>}
          </li>)}</ul>)}
      <div className="row pager">
        <button disabled={busy || !stack.length} onClick={()=>move(stack.slice(0,-1))}><ChevronLeft size={16}/>Previous</button>
        <small>Page {stack.length+1}</small>
        <button disabled={busy || !page?.nextCursor} onClick={()=>move([...stack,page.nextCursor])}>Next<ChevronRight size={16}/></button>
      </div>
    </div>
  </>;
}

export function Change({section,row,action,defaults={},save,busy,issue,close}) {
  const dialog=useRef(null);
  const [key]=useState(()=>crypto.randomUUID());
  const [validation,check]=useState('');
  useEffect(()=>{dialog.current.showModal();},[]);
  function submit(e) {
    e.preventDefault();
    const data=Object.fromEntries(new FormData(e.currentTarget));
    for (const k of Object.keys(data)) {
      if (!data[k]) delete data[k];
      else if (k.endsWith('At')) data[k]=new Date(data[k]).toISOString();
      else if (['amountMinor','discountBps'].includes(k)) data[k]=Number(data[k]);
      else data[k]=data[k].trim();
    }
    if (data.endsAt && data.endsAt<=data.startsAt) return check('End time must follow start time.');
    check('');
    if (data.currency) data.currency=data.currency.toUpperCase();
    if (row?.version) data.expectedVersion=row.version;
    if (action==='verify') return save('hosts/'+row.id+'/verify',data,'POST');
    if (row) return save(section+'/'+row.id,{...data,action},'PATCH');
    save(section,data,'POST',section==='entries'?key:undefined);
  }
  const title=row?labels[action]:'Add '+singular[section];
  return <dialog ref={dialog} aria-labelledby="dialog-title" onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <div className="row"><h2 id="dialog-title">{title}</h2><button aria-label="Dismiss" disabled={busy} onClick={close}><X size={18}/></button></div>
    {row ? <p>{row.name} · {row.status}</p> : hint[section] && <p>{hint[section]}</p>}
    {action==='close' && <p role="alert">Closing this account permanently disables sign-in.</p>}
    <form onSubmit={submit}>
      {(action==='rename' || (!row && !['offers','entries'].includes(section))) &&
        <label>Name<input name="name" required maxLength={({users:120,hosts:160,events:240,tasks:200})[section]} defaultValue={row?.name}/></label>}
      {!row && section==='users' && <label>Email<input type="email" name="email" required/></label>}
      {!row && section==='hosts' && <>
        <label>Owner ID<input name="ownerId" required/></label>
        <label>Kind<select name="kind"><option>organization</option><option>individual</option></select></label></>}
      {!row && ['events','entries'].includes(section) && <label>Host ID<input name="hostId" defaultValue={defaults.hostId} required/></label>}
      {!row && section==='events' && <label>Category<input name="category" required maxLength={60}/></label>}
      {!row && section==='tasks' && <label>Due date (optional, local time)<input name="dueAt" type="datetime-local"/></label>}
      {section==='offers' && <>
        <label>Code<input name="code" required pattern="[a-zA-Z0-9_\-]{3,40}"/></label>
        <label>Event ID (optional)<input name="eventId"/></label>
        <label>Discount in basis points (100 = 1%)<input name="discountBps" type="number" min="1" max="10000" required/></label>
        <label>Starts (local time)<input name="startsAt" type="datetime-local" required/></label>
        <label>Ends (local time)<input name="endsAt" type="datetime-local" required/></label></>}
      {section==='entries' && <>
        <label>Kind<select name="kind"><option value="cost">Cost</option><option value="fee">Fee</option></select></label>
        <label>Currency<input name="currency" pattern="[a-zA-Z]{3}" defaultValue={defaults.currency} required/></label>
        <label>Amount in minor units<input type="number" name="amountMinor" required min="1" max="9007199254740991"/></label></>}
      <label>Reason<input name="reason" required minLength={5} maxLength={500} placeholder="At least five characters"/></label>
      {(validation || issue) && <p role="alert">{validation || issue}</p>}
      <button className="primary" disabled={busy}>{busy?'Saving…':'Confirm '+title.toLowerCase()}</button>
    </form>
  </dialog>;
}
