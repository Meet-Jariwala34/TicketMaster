import {Skeleton} from '../../app/Skeleton';
import React, { useEffect, useState } from 'react';
import { CalendarDays, MapPin, Printer, Ticket } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { api, message, when } from '../seat-picker/api';

export default function Passes({url,total,order}) {
  const [items,set]=useState(null);
  const [error,fail]=useState('');
  useEffect(()=>{
    api(url+'/tickets').then(data=>set(data.items)).catch(error=>fail(message(error)));
  },[url]);
  if (error) return <p role="alert" className="warning">{error} <a href={location.href}>Reload tickets</a></p>;
  if (!items) return <Skeleton label="Loading tickets"/>;
  return <>
    <div className="pass-actions">
      <span className="muted">{items.length} {items.length===1?'ticket':'tickets'} · {total} · Test booking</span>
      <button className="link" onClick={()=>window.print()}><Printer size={17}/>Print or save PDF</button>
    </div>
    {items.map((item,i)=><article className="pass" key={item.id} aria-label={'Ticket '+(i+1)}>
      <div className="pass-main">
        <div className="pass-brand"><Ticket size={22}/>TicketMaster <span>Test ticket · {i+1} of {items.length}</span></div>
        <h2>{item.title}</h2>
        <p><CalendarDays/>{when(item,{weekday:'short',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'})}</p>
        <p><MapPin/>{item.venue}, {item.city} · {item.hall}</p>
        <dl>{[['Section',item.section],['Row',item.row],['Seat',item.label]].map(([name,value])=>
          <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      </div>
      <div className="pass-stub">
        {item.code ? <QRCodeSVG value={item.code} title={'Entry code for '+item.row+item.label}
          size={172} marginSize={4} level="M"/> : <strong>{item.status.toUpperCase()}</strong>}
        <span>{item.id.slice(0,8).toUpperCase()}</span>
        {item.code && <details className="entry-code">
          <summary>Show entry code</summary>
          <input readOnly aria-label="Full entry code" value={item.code} onFocus={e=>e.target.select()}/>
          <small>Only share with gate staff.</small>
        </details>}
      </div>
    </article>)}
    <p className="muted text-sm break-all">Order {order.id}</p>
    <p className="muted text-sm mt-2">Keep these codes private. Reopen them in My orders. Test tickets are for local review only.</p>
  </>;
}
