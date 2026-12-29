import React, {useState} from 'react';
import {ArrowRight, CalendarDays, Plus} from 'lucide-react';
import {amount,fields,useStudio,Heading,Page,Tag,Save,useData,Loading,localTime} from './shared';
import {Schedule} from './Schedule';
import {Balance} from './Reports';

export function EventLink({event}) {
  return <a href={'#event/'+event.id} className="hs-event">
    <CalendarDays/><div><strong>{event.title}</strong><small>{event.category}</small></div>
    <Tag value={event.status}/><ArrowRight/>
  </a>;
}

export function Events() {
  const {base,edit}=useStudio();
  return <><Heading title="Events">{edit && <a href="#new" className="hs-primary"><Plus/>Create event</a>}</Heading>
    <section className="hs-box">
      <Page path={base+'/events'} empty="No events yet. A new draft will appear here.">{e=><EventLink event={e} key={e.id}/>}</Page>
    </section></>;
}

export function Draft({id}) {
  const {base,mutate}=useStudio();
  const event=useData(id?base+'/events/'+id:null);
  if(id && !event) return <Loading failed={event===null}/>;
  if(event && event.status!=='draft') return <p>Only drafts can be edited.</p>;
  function submit(e) {
    e.preventDefault();
    const {performers,language,genre,...data}=fields(e);
    data.metadata={...event?.metadata,language:language?.trim()||undefined,genre:genre?.trim()||undefined,performers:performers.split(',').map(s=>s.trim()).filter(Boolean)};
    if(id) data.expectedVersion=event.version;
    mutate(id?'/events/'+id:base+'/events',data,id?'PATCH':'POST','Draft saved.',result=>{location.hash='event/'+result.id;});
  }
  return <><a href="#events">← Events</a>
    <Heading title={id?'Edit draft':'Create event'}/>
    <section className="hs-box"><span className="hs-kicker">Step 1 of 3</span><h2>Event details</h2>
      <form onSubmit={submit}>
        <label>Event title<input required maxLength={240} name="title" defaultValue={event?.title}/></label>
        <label>Category<input required maxLength={60} list="hs-category" name="category" defaultValue={event?.category}/></label>
        <datalist id="hs-category">{['Concert','Sports','Comedy','Theatre','Film'].map(c=><option key={c}>{c}</option>)}</datalist>
        <label>Language (optional)<input maxLength={60} name="language" defaultValue={event?.metadata.language}/></label>
        <label>Genre (optional)<input maxLength={60} name="genre" defaultValue={event?.metadata.genre}/></label>
        <label>Performers (comma separated)<input name="performers" defaultValue={event?.metadata.performers?.join(', ')}/></label>
        <label>Description<textarea name="description" maxLength={4000} defaultValue={event?.description}/></label>
        <Save>{id?'Save changes':'Save draft & continue'}</Save>
      </form>
    </section></>;
}

export function EventDetail({id}) {
  const {base,host,owner,edit,mutate,busy}=useStudio();
  const event=useData(base+'/events/'+id);
  const report=useData(base+'/events/'+id+'/report');
  if(!event) return <Loading failed={event===null}/>;
  const path='/events/'+id;
  const draft=event.status==='draft';
  const verified=host.status==='verified';
  const seats=report?.performances || [];
  const currencies=[...new Set(seats.map(s=>s.currency).filter(Boolean))];
  const sum=k=>seats.reduce((n,s)=>n+s[k],0);
  return <><a href="#events">← Events</a>
    <Heading title={event.title}><Tag value={event.status}/></Heading>
    <section className="hs-box"><div className="hs-line"><h2>{event.category}</h2>
      {draft && edit && <a href={'#edit/'+id}>Edit draft</a>}
      {event.status==='published' && <>
        <a href={'?hostId='+host.id}>View host on Discover <ArrowRight/></a>
        <a href={'?event='+id}>Open ticket page <ArrowRight/></a>
      </>}
    </div>
      {event.metadata.performers?.length>0 && <p>{event.metadata.performers.join(' · ')}</p>}
      {event.description && <p>{event.description}</p>}
      <small>Event ID · {id}</small>
    </section>
    {draft && <span className="hs-kicker">Step 2 of 3 · Schedule & pricing</span>}
    {seats.length>0 && <div className="hs-box"><h2>Seat inventory · {seats.length} {seats.length===1?'show':'shows'}</h2>
      <dl className="hs-balance">{['capacity','sold','held','available'].map(k=>
        <div key={k}><dt>{k}</dt><dd>{sum(k)}</dd></div>)}</dl>
      {!draft && seats.length>1 && finance && currencies.map(currency=>{
        const rows=seats.filter(s=>s.currency===currency);
        const totals=Object.fromEntries(['face','coupons','commission','hostNet'].map(k=>
          [k,rows.reduce((sum,row)=>sum+BigInt(row[k]),0n)]));
        return <div key={currency}><h3>Event totals · {currency}</h3><Balance row={totals} currency={currency}/></div>;
      })}
    </div>}
    {event.performances.map(show=><Show key={show.id} show={show} data={seats.find(s=>s.id===show.id)}
      remove={edit && draft?()=>confirm('Remove this showtime?') && mutate(path+'/performances/'+show.id+
        '?expectedVersion='+event.version,undefined,'DELETE','Showtime removed.'):null}/>)}
    {draft && edit && <Schedule event={event}/>}
    {draft && <section className="hs-box"><span className="hs-kicker">Step 3 of 3</span><h2>Review & publish</h2>
      <p>{!owner?'Only the owner can publish.':!verified?'Your host is awaiting verification. Refresh after approval.':
        !event.performances.length?'Add at least one showtime.':'Check your times and prices. Publishing locks the draft and opens the event to buyers.'}</p>
      {owner && <div className="hs-line">
        <button className="hs-primary" disabled={busy || !verified || !event.performances.length}
          onClick={()=>confirm('Publish this event to buyers?') && mutate(path+'/publish',{expectedVersion:event.version},'POST','Your event is published.')}>Publish event</button>
        <button disabled={busy} onClick={()=>confirm('Archive this draft and remove all scheduled shows?') &&
          mutate(path+'?expectedVersion='+event.version,undefined,'DELETE','Draft archived.',()=>{location.hash='events';})}>Archive draft</button>
      </div>}
    </section>}
  </>;
}

function Show({show,data,remove}) {
  const {busy,base,finance}=useStudio();
  const [expanded,toggle]=useState(false);
  return <section className="hs-box">
    <div className="hs-line"><h2>{localTime(show.startsAt,show.timeZone)}</h2><Tag value={show.status}/></div>
    <p>{show.venue} · {show.hall} · {show.timeZone}</p>
    <small>Sales from {localTime(show.salesOpenAt,show.timeZone)} until {localTime(show.salesCloseAt,show.timeZone)}</small>
    <p>{show.tiers.map(t=>t.section+' '+amount(show.currency,t.priceMinor)).join(' · ')}</p>
    {data && <>
      <div className="hs-line"><b>{data.sold} of {data.capacity} sold · {data.occupancyPct}%</b>
        <span>{data.held} held · {data.available} available</span></div>
      <progress aria-label="Sold seats" max={data.capacity} value={data.sold}/>
      {finance && data.currency && show.status!=='draft' && <>
        <Balance row={data} currency={data.currency}/>
        <button onClick={()=>toggle(!expanded)} aria-expanded={expanded}>{expanded?'Hide bookings':'View bookings'}</button>
        {expanded && <Page path={base+'/performances/'+show.id+'/bookings'} empty="No completed bookings for this show.">
          {b=><div key={b.id} className="hs-line hs-item">
            <div>{localTime(b.createdAt,show.timeZone)} · {b.quantity} tickets<small>Order {b.id}</small></div>
            <Tag value={b.status}/><div><small>Buyer paid {amount(b.currency,b.totalMinor)}</small>
              {b.hostNet!==null && <><small>Platform coupon {amount(b.currency,b.coupons)} · {b.rateBps/100}% commission {amount(b.currency,b.commission)}</small>
              <strong>Earned {amount(b.currency,b.hostNet)}</strong></>}</div>
          </div>}
        </Page>}
      </>}
    </>}
    {remove && <button disabled={busy} onClick={remove}>Remove showtime</button>}
  </section>;
}
