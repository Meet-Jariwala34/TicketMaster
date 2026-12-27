import React, { useMemo, useState } from 'react';
import { Accessibility, Check, X } from 'lucide-react';
import { money } from './api';

const compare=new Intl.Collator('en',{numeric:true}).compare;
function groupRows(seats) {
  const rows=new Map();
  for (const seat of seats) {
    const key=JSON.stringify([seat.section,seat.row]);
    if (!rows.has(key)) rows.set(key,{key,section:seat.section,row:seat.row,seats:[]});
    rows.get(key).seats.push(seat);
  }
  for (const group of rows.values()) group.seats.sort((a,b)=>compare(a.label,b.label));
  return [...rows.values()].sort((a,b)=>compare(a.row,b.row) || compare(a.section,b.section));
}

export default function SeatMap({seats,chosen,held,disabled,choose}) {
  const rows=useMemo(()=>groupRows(seats),[seats]);
  const [start,move]=useState(0);
  const visible=rows.slice(start,start+10);
  const active=new Set(held ? held.items.map(item=>item.seatId) : chosen);
  return <>
    <div className="keyline">
      <span><i/>Available</span><span><i className="picked"/>{held?'Held by you':'Selected'}</span>
      <span><i className="unavailable"/>Unavailable</span><span><Accessibility size={16}/>Accessible</span>
    </div>
    <div className="stage-view">Stage</div>
    <div className="chairs">
      {visible.map(({key,section,row,seats:line},index)=><React.Fragment key={key}>
        {visible[index-1]?.section!==section &&
          <h3>{section} · {money(line[0].currency,line[0].priceMinor)}</h3>}
        <div className="chair-row" role="group" aria-label={section+' row '+row}>
          <strong aria-hidden="true">{row}</strong>
          {line.map((seat,i)=>{
            const selected=active.has(seat.id);
            const unavailable=!selected && !seat.available;
            const label=seat.row+seat.label;
            const aisle=line.length>=8 && i===Math.ceil(line.length/2);
            return <button key={seat.id} type="button" aria-pressed={selected}
              className={'chair '+(selected?'picked':unavailable?'unavailable':'')+(aisle?' aisle':'')}
              disabled={disabled || unavailable || Boolean(held)}
              title={section+' '+label+' · '+money(seat.currency,seat.priceMinor)}
              aria-label={section+' '+label+(seat.accessible?' accessible':'')+(unavailable?' unavailable':'')}
              onClick={()=>choose(seat.id)}>
              {selected?<Check/>:unavailable?<X/>:seat.accessible?<Accessibility/>:seat.label}
            </button>;
          })}
          <strong aria-hidden="true">{row}</strong>
        </div>
      </React.Fragment>)}
    </div>
    {rows.length>10 && <div className="flex justify-between mt-5">
      <button disabled={start===0} className="link" onClick={()=>move(start-10)}>Previous rows</button>
      <button disabled={start+10>=rows.length} className="link" onClick={()=>move(start+10)}>Next rows</button>
    </div>}
  </>;
}
