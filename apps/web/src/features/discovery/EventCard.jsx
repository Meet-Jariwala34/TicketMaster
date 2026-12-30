import React,{useState} from 'react';
import { ArrowUpRight, ArrowRight, ChevronLeft, ChevronRight, Clock3, MapPin, CalendarDays, Sparkles } from 'lucide-react';
import {money,when} from '../seat-picker/api';

const covers={'Afterglow':'song','Night Rally':'court','Off Script':'com','Blue Hour':'theatre',
  'Signal Garden':'guy','Paper Planets':'planet','Echo Harbor':'band','The Last Orbit':'film'};
const genres={sports:'match',match:'court',concert:'vocal',film:'film',movie:'film',
  theatre:'theatre',comedy:'sound',dance:'blue'};
const wides={song:'singer',film:'planet',match:'court',sound:'com',blue:'festival'};
export function photo(event,large=false){
  if (event.posterAssetId?.startsWith('thumb_')) return '/api/v1/events/'+event.id+'/thumbnail/'+event.posterAssetId;
  const type=event.category.toLowerCase();
  const key=Object.hasOwn(covers,event.title)?covers[event.title]:
    Object.hasOwn(genres,type)?genres[type]:'festival';
  const file=large?(wides[key]||key)+'-wide':key;
  return import.meta.env.BASE_URL+'photos/'+file+'.webp';
}
const link=event=>import.meta.env.BASE_URL+'?event='+event.id+'&show='+event.performanceId;
const time=event=>when(event,{hour:'numeric',minute:'2-digit'});
const date=event=>when(event,{weekday:'short',day:'numeric',month:'short'});

export function EventCard({event}) {
  return <a className="card" href={link(event)}>
    <div className="card-image">
      <img loading="lazy" src={photo(event)} width="660" height="420" alt=""/>
      <time className="badge" dateTime={event.startsAt}>
        {when(event,{day:'2-digit'})}<span>{when(event,{month:'short'})}</span>
      </time>
    </div>
    <div className="card-info">
      <div className="card-meta"><span>{event.category}</span><span><Clock3 size={14}/>{time(event)}</span></div>
      <h3 title={event.title}>{event.title}</h3>
      <p><MapPin size={15}/><span>{event.venue}, {event.city}</span></p>
      <div className="card-price"><span>From <b>{money(event.currency,event.priceMinor)}</b></span>
        <ArrowUpRight size={19}/></div>
    </div>
  </a>;
}

export function Spotlight({events}) {
  const [index,select]=useState(0);
  const slides=events.slice(0,5);
  const current=index%slides.length;
  const event=slides[current];
  return <section className="spotlight" aria-label="Featured events" aria-roledescription="carousel">
    <img key={event.id} alt="" src={photo(event,true)} width="1400" height="840" fetchPriority="high"/>
    <div className="feature-copy" aria-live="polite" aria-atomic="true">
      <span className="spot-label"><Sparkles size={16}/>In the spotlight</span>
      <h2 className={event.title.length>22?'long-title':''} title={event.title}>{event.title}</h2>
      <div className="feature-meta">
        <span><CalendarDays/><b>{date(event)} · {time(event)}</b></span>
        <span><MapPin/><b>{event.venue}, {event.city}</b></span>
      </div>
      <a className="book-link" href={link(event)}>Get tickets <ArrowRight size={18}/></a>
    </div>
    {slides.length>1 &&
      <div className="slide-nav" role="group" aria-label="Featured event controls">
        <button aria-label="Previous featured event" onClick={()=>select((current+slides.length-1)%slides.length)}><ChevronLeft/></button>
        <div className="slide-dots">{slides.map((item,i)=><button key={item.id} aria-label={'Show '+item.title}
        aria-pressed={i===current} onClick={()=>select(i)}/>)}</div>
        <button aria-label="Next featured event" onClick={()=>select((current+1)%slides.length)}><ChevronRight/></button>
      </div>
    }
  </section>;
}
