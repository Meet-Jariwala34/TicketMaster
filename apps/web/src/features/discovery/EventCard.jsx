import React from 'react';
import { ArrowUpRight, Clock3, MapPin } from 'lucide-react';
import { Poster } from './Poster';

function price(currency,minor) {
  const format = new Intl.NumberFormat('en-IN',{style:'currency',currency,trailingZeroDisplay:'stripIfInteger'});
  return format.format(minor/10**format.resolvedOptions().maximumFractionDigits);
}
export function EventCard({event}) {
  const date = new Date(event.startsAt);
  const format = options => date.toLocaleString('en-IN',{...options,timeZone:event.timeZone});
  return <a className="card" href={'/local/discover/?event='+event.id+'&show='+event.performanceId}>
    <div className="relative overflow-hidden">
      <Poster event={event}/>
      <time className="badge" dateTime={event.startsAt}>
        <span>{format({month:'short'})}</span>{format({day:'2-digit'})}
      </time>
    </div>
    <div className="p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="type">{event.category}</span>
        <span className="muted text-xs flex items-center gap-1"><Clock3 size={14}/>{format({hour:'numeric',minute:'2-digit'})}</span>
      </div>
      <h2 className="text-2xl font-bold tracking-tight mt-1 truncate">{event.title}</h2>
      <p className="muted flex items-center gap-1.5 text-sm mt-1"><MapPin size={15}/><span className="truncate">{event.venue}, {event.city}</span></p>
      <div className="bottom flex items-center justify-between">
        <span><span className="muted text-sm">From </span><b>{price(event.currency,event.priceMinor)}</b></span>
        <span className="open">View show <ArrowUpRight size={16}/></span>
      </div>
    </div>
  </a>;
}
