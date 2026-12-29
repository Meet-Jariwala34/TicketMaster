import {Skeleton} from '../../app/Skeleton';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { api } from '../seat-picker/api';

export const StudioContext=createContext(null);
export const useStudio=()=>useContext(StudioContext);
export const fields=e=>Object.fromEntries(new FormData(e.currentTarget));
export const today=(offset=0)=>new Date(Date.now()+offset*86400000).toISOString().slice(0,10);
export const localTime=(iso,zone)=>new Date(iso).toLocaleString('en-IN',{
  timeZone:zone,dateStyle:'medium',timeStyle:'short'
});
export function amount(currency,value) {
  const fmt=new Intl.NumberFormat('en-IN',{style:'currency',currency,trailingZeroDisplay:'stripIfInteger'});
  const digits=fmt.resolvedOptions().maximumFractionDigits;
  const raw=String(value).replace('-','').padStart(digits+1,'0');
  return fmt.format((String(value).startsWith('-')?'-':'')+
    (digits?raw.slice(0,-digits)+'.'+raw.slice(-digits):raw));
}

const errors={
  INVALID_THUMBNAIL:'Choose a valid still JPEG, PNG or WebP image up to 2 MB and 16 megapixels.',
  BODY_TOO_LARGE:'Choose a smaller image (maximum 2 MB) or reduce the event details.',
  REGISTRATION_PAUSED:'Host registration is temporarily paused. Try again later.',
  FORBIDDEN:'Your current role does not allow that action.',
  NOT_FOUND:'Record unavailable. Check the ID and your organization access.',
  INVALID_INPUT:'Check the required fields, time zone and identifiers.',
  HOST_NOT_VERIFIED:'An independent administrator must verify your host before publication.',
  STALE_VERSION:'This draft changed. Refresh and review the latest version.',
  VENUE_IN_USE:'Venue details are locked while a show is scheduled.',
  HALL_OCCUPIED:'This hall is already booked during those hours.',
  INVALID_SCHEDULE:'Sales must close in the future and by the start of the show.',
  INCOMPLETE_PERFORMANCE:'Check every showtime and its sales window before publishing.',
  SECTION_PRICES_REQUIRED:'Price every section of the selected hall.',
  OWNER_PROTECTED:'An owner cannot be reassigned.',
  ALREADY_EXISTS:'That record already exists.',
  PERFORMANCE_LIMIT:'Each event supports up to 50 shows.',
  INVALID_PERIOD:'Choose an inclusive range between 1 and 366 days.',
  EVENT_NOT_DRAFT:'Only draft events can be edited.'
};
export const explain=e=>errors[e.code] || (e.code?e.message:'Could not reach the server. Refresh to check the latest state.');

export async function allPages(path,signal) {
  const items=[];
  let cursor;
  do {
    const page=await api(path+'?limit=50'+(cursor?'&cursor='+cursor:''),{signal});
    items.push(...page.items);
    cursor=page.nextCursor;
  } while (cursor);
  return items;
}

export function useData(path,all=false) {
  const {revision,fail}=useStudio();
  const [result,set]=useState(null);
  useEffect(()=>{
    if (!path) return;
    const c=new AbortController();
    const request=all?allPages(path,c.signal):api(path,{signal:c.signal});
    request.then(data=>{if(!c.signal.aborted) set({path,data});})
      .catch(error=>{if(!c.signal.aborted){set({path,data:null});fail(error);}});
    return ()=>c.abort();
  },[path,all,revision]);
  return path && result?.path===path?result.data:undefined;
}

export function Page({path,empty,children}) {
  const [stack,set]=useState([]);
  const data=useData(path+'?limit=12'+(stack.length?'&cursor='+stack.at(-1):''));
  return <>{!data?<Loading failed={data===null}/>:data.items.length?data.items.map(children):<p className="hs-quiet">{empty}</p>}
    {(stack.length>0 || data?.nextCursor) && <div className="hs-line hs-page">
      <button disabled={!stack.length} onClick={()=>set(stack.slice(0,-1))}>Previous</button>
      Page {stack.length+1}
      <button disabled={!data?.nextCursor} onClick={()=>set([...stack,data.nextCursor])}>Next</button>
    </div>}
  </>;
}
export function Loading({failed}) {
  return failed ? <div role="status" className="hs-quiet">Data unavailable. Use Refresh to retry.</div> : <Skeleton label="Loading host data"/>;
}
export function Tag({value}) {
  return <span className="hs-tag" data-tone={value}>{value.replaceAll('_',' ')}</span>;
}
export function Save({children,disabled=false}) {
  const {busy}=useStudio();
  return <button className="hs-primary" disabled={busy||disabled}>{busy?'Saving…':children}</button>;
}
export function Heading({title,children}) {
  return <div className="hs-line hs-heading"><h1>{title}</h1>{children}</div>;
}
