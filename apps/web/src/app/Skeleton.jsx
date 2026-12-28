import React from 'react';

export function Skeleton({kind='rows',label='Loading content'}) {
  return <div role="status" aria-label={label} className={'placeholder ph-'+kind}>
    {kind==='seats' ? <>
      <b/>{Array.from({length:40},(_,i)=><i key={i}/>)}
    </> : <><b/><i/><i/><i/></>}
  </div>;
}

export function CardGridLoader(){
  return <div className="event-grid" role="status" aria-label="Loading events">
    {[1,2,3,4].map(i=><div className="placeholder ph-card" key={i}><b/><i/><i/><i/></div>)}
  </div>;
}
