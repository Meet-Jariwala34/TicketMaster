import React,{useState} from 'react';
import {Plus, Trash2, MapPin} from 'lucide-react';
import {Heading, Page, Save, fields, useStudio, useData, Loading} from './shared';

export function Venues() {
  const {base,edit}=useStudio();
  return <><Heading title="Venues">{edit && <a href="#venue" className="hs-primary"><Plus/>Add venue</a>}</Heading>
    <Page path={base+'/venues'} empty="No venues yet. Add a venue and its first seating plan to schedule shows.">
      {venue=><section className="hs-box" key={venue.id}>
        <div className="hs-line"><h2>{venue.name}</h2>{edit && <a href={'#hall/'+venue.id}><Plus/>Add hall</a>}</div>
        <p><MapPin/> {venue.address}, {venue.city} · {venue.timeZone}</p>
        {edit && <AddressEditor venue={venue}/>}
        {venue.plans.map(plan=><SavedPlan key={plan.mapId} plan={plan}/>)}
      </section>}
    </Page></>;
}

function SavedPlan({plan}) {
  const {base}=useStudio();
  const [open,toggle]=useState(false);
  const data=useData(open?base+'/maps/'+plan.mapId:null);
  return <>
    <div className="hs-line hs-item">
          <b>{plan.name}</b>
          <span>{Object.entries(plan.sections).map(([k,n])=>k+' · '+n).join(' / ')} seats</span>
      <button aria-expanded={open} onClick={()=>toggle(!open)}>{open?'Hide map':'View map'}</button>
    </div>
    {open && (data?<div className="hs-map" tabIndex={0} role="region" aria-label="Saved seat map">
      <div>Stage · Highlighted seats are accessible</div>
      {data.rows.map(r=><div className="hs-seats" key={JSON.stringify([r.section,r.label])}>
        <b>{r.section} · {r.label}</b>
        {Array.from({length:r.count},(_,i)=><span key={i} data-accessible={r.accessible.includes(String(i+1))}>
          {i+1}{r.accessible.includes(String(i+1)) && <span className="sr-only"> accessible</span>}</span>)}
      </div>)}
    </div>:<Loading failed={data===null}/>)}
  </>;
}

function AddressEditor({venue}) {
  const {mutate}=useStudio();
  const [editing,toggle]=useState(false);
  return editing?<form onSubmit={e=>{
    e.preventDefault();
    mutate('/venues/'+venue.id,fields(e),'PATCH','Venue updated.',()=>toggle(false));
  }}>
    <Address venue={venue}/>
    <div className="hs-actions"><Save>Save changes</Save>
      <button type="button" onClick={()=>toggle(false)}>Cancel</button></div>
  </form>:<button onClick={()=>toggle(true)}>Edit venue</button>;
}
const row=(n=0)=>({section:'Stalls',label:String.fromCharCode(65+n%26)+(n>=26?Math.floor(n/26):''),count:10,accessible:[]});

export function VenueForm({venueId}) {
  const {base,mutate}=useStudio();
  const [rows,set]=useState([row(),row(1)]);
  const [error,warn]=useState('');
  function patch(i,data) {
    set(old=>old.map((r,j)=>i===j?{...r,...data}:r));
  }
  function toggle(i,n) {
    const current=rows[i].accessible;
    patch(i,{accessible:current.includes(n)?current.filter(x=>x!==n):[...current,n]});
  }
  const count=rows.reduce((sum,r)=>sum+Number(r.count),0);
  function submit(e) {
    e.preventDefault();
    const {hallName,...venue}=fields(e);
    const hall={name:hallName,rows:rows.map(r=>({...r,label:r.label.trim(),section:r.section.trim(),count:Number(r.count)}))};
    if(new Set(hall.rows.map(r=>JSON.stringify([r.section,r.label]))).size!==rows.length)
      return warn('Row labels must be unique within each section.');
    if(count>5000) return warn('A hall can contain up to 5,000 seats.');
    warn('');
    const path=venueId?'/venues/'+venueId+'/halls':base+'/venues';
    mutate(path,venueId?hall:{...venue,hall},'POST','Seating plan saved.',()=>{location.hash='venues';});
  }
  return <><a href="#venues">← Venues</a><Heading title={venueId?'Add hall':'Add venue'}/>
    <form onSubmit={submit}>
      {!venueId && <Address/>}
      <section className="hs-box">
        <h2>Seating plan</h2><p>Each section gets its own ticket price when you schedule a show. Published plans are fixed.</p>
        <label>Hall name<input required name="hallName" maxLength={120} defaultValue="Main hall"/></label>
        {rows.map((r,i)=><div key={i} className="hs-row">
          <label>Section<input required value={r.section} maxLength={50} onChange={e=>patch(i,{section:e.target.value})}/></label>
          <label>Row<input required value={r.label} maxLength={12} onChange={e=>patch(i,{label:e.target.value})}/></label>
          <label>Seats<input required type="number" min="1" max="200" value={r.count} onChange={e=>{
            const count=e.target.value;
            patch(i,{count,accessible:r.accessible.filter(n=>n<=Number(count))});
          }}/></label>
          <button type="button" aria-label={'Delete row '+r.label} disabled={rows.length===1} onClick={()=>set(rows.filter((_,j)=>j!==i))}><Trash2/></button>
        </div>)}
        <button type="button" disabled={rows.length>=100} onClick={()=>set([...rows,{...row(rows.length),section:rows.at(-1).section}])}><Plus/>Add row</button>
        <div className="hs-line"><h2>{count} seats</h2><span>{rows.reduce((sum,r)=>sum+r.accessible.length,0)} accessible</span></div>
        <p>Select a seat below to mark it accessible. Select again to clear.</p>
        <div className="hs-map" role="region" aria-label="Interactive seat map" tabIndex={0}>
          <div>Stage</div>
          {rows.map((r,i)=><div className="hs-seats" key={i}>
            <strong>{r.label}</strong>
            {Array.from({length:Math.min(Number(r.count),200)},(_,j)=><button type="button" key={j}
              aria-label={r.section+' '+r.label+(j+1)} aria-pressed={r.accessible.includes(j+1)}
              onClick={()=>toggle(i,j+1)}>{j+1}</button>)}
          </div>)}
        </div>
      </section>
      {error && <p role="alert" className="hs-error">{error}</p>}
      <Save>{venueId?'Save hall':'Save venue'}</Save>
    </form></>;
}

function Address({venue={}}) {
  return <section className="hs-box hs-grid">
        <label>Venue name<input required maxLength={160} name="name" defaultValue={venue.name}/></label>
        <label>Street address<input required maxLength={300} name="address" defaultValue={venue.address}/></label>
        <label>City<input required name="city" defaultValue={venue.city} maxLength={120}/></label>
        <label>Country code<input required name="countryCode" defaultValue={venue.countryCode || 'IN'} pattern="[A-Z]{2}"/></label>
        <label>Venue time zone<input required name="timeZone" defaultValue={venue.timeZone || 'Asia/Kolkata'} list={venue.id || "hs-zones"}/></label>
        <datalist id={venue.id || "hs-zones"}>{Intl.supportedValuesOf('timeZone').map(z=><option key={z}>{z}</option>)}</datalist>
      </section>;
}
