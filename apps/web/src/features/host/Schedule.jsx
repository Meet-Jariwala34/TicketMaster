import React,{useState} from 'react';
import {useStudio, Save, fields, useData, Loading} from './shared';

// Interpret a wall clock in the venue's zone. Test the offsets on both sides
// of a possible DST change and reject missing or ambiguous local minutes.
function instant(value,zone) {
  const wall=Date.parse(value+'Z');
  const format=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',
    day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const display=t=>format.format(t).replace(' ','T');
  const offsets=new Set([wall-86400000,wall+86400000].map(t=>Date.parse(display(t)+'Z')-t));
  const matches=[...offsets].map(d=>wall-d).filter(t=>display(t)===value);
  if(matches.length!==1) throw Error('This time is skipped or repeated in '+zone+'. Select a different time.');
  return new Date(matches[0]).toISOString();
}
function minor(price,digits) {
  const [whole,fraction='']=price.trim().split('.');
  if(!/^\d+(\.\d+)?$/.test(price.trim()) || fraction.length>digits)
    throw Error('Use a positive price with at most '+digits+' decimal places.');
  const value=Number(whole+fraction.padEnd(digits,'0'));
  if(value<1 || value>1000000000) throw Error('Prices must be between 1 and 1,000,000,000 minor units.');
  return value;
}

export function Schedule({event}) {
  const {base,mutate}=useStudio();
  const venues=useData(base+'/venues',true);
  const [map,choose]=useState('');
  const [currency,set]=useState('INR');
  const [issue,warn]=useState('');
  if(!venues) return <Loading failed={venues===null}/>;
  const plans=venues.flatMap(v=>v.plans.map(p=>({...p,zone:v.timeZone,title:v.name+' · '+p.name+' · '+v.city})));
  const plan=plans.find(p=>p.mapId===map) || plans[0];
  if(!plan) return <section className="hs-box"><h2>Set up seating first</h2>
    <p>Your draft is saved. Add a venue, then return to Events to schedule it.</p><a href="#venue">Add venue</a></section>;
  const digits=new Intl.NumberFormat('en',{style:'currency',currency}).resolvedOptions().maximumFractionDigits;
  function submit(e) {
    e.preventDefault();
    const form=e.currentTarget;
    try {
      const data=fields(e);
      const when=k=>instant(data[k],plan.zone);
      const startsAt=when('startsAt'),endsAt=when('endsAt');
      const salesOpenAt=data.opens?when('opens'):new Date().toISOString();
      const salesCloseAt=data.closes?when('closes'):startsAt;
      if(!(salesOpenAt<salesCloseAt && salesCloseAt<=startsAt && startsAt<endsAt && Date.parse(salesCloseAt)>Date.now()))
        throw Error('Sales must close in the future, after opening and by showtime. The show must end after it starts.');
      const tiers=Object.keys(plan.sections).map((section,i)=>({section,priceMinor:minor(data['tier'+i],digits)}));
      warn('');
      mutate('/events/'+event.id+'/performances',{expectedVersion:event.version,mapId:plan.mapId,startsAt,endsAt,
        salesOpenAt,salesCloseAt,currency,tiers},'POST','Showtime added.',()=>{
          form.reset();set('INR');choose('');
        });
    } catch(e){warn(e.message);}
  }
  return <section className="hs-box"><h2>Add a showtime</h2>
    <form onSubmit={submit}>
      <label>Venue and hall<select value={plan.mapId} onChange={e=>choose(e.target.value)}>
        {plans.map(p=><option key={p.mapId} value={p.mapId}>{p.title}</option>)}</select></label>
      <p>Enter times in <strong>{plan.zone}</strong>. Leave sales times blank to open immediately and close at showtime.</p>
      <div className="hs-grid">
        <label>Starts<input name="startsAt" type="datetime-local" required/></label>
        <label>Ends<input name="endsAt" type="datetime-local" required/></label>
        <label>Open sales (optional)<input name="opens" type="datetime-local"/></label>
        <label>Close sales (optional)<input name="closes" type="datetime-local"/></label>
      </div>
      <h3>Ticket pricing</h3>
      <div className="hs-grid">
        <label>Currency<select value={currency} onChange={e=>set(e.target.value)}>
          {Intl.supportedValuesOf('currency').map(c=><option key={c}>{c}</option>)}</select></label>
        {Object.entries(plan.sections).map(([section,n],i)=><label key={plan.mapId+section}>
          {section} · {n} seats ({currency})<input name={'tier'+i} inputMode="decimal" required placeholder="Price per seat"/></label>)}
      </div>
      {issue && <p className="hs-error" role="alert">{issue}</p>}
      <Save>Add showtime</Save>
    </form></section>;
}
