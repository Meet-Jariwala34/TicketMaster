import React,{useState,useEffect} from 'react';
import {Heart} from 'lucide-react';
import {api} from '../seat-picker/api';

export default function SaveEvent({account,eventId}) {
  const path='/me/favorites/'+eventId;
  const [saved,set]=useState(null);
  const [pending,wait]=useState(false);
  const [error,fail]=useState('');
  useEffect(()=>{
    api(path).then(r=>set(r.saved)).catch(()=>fail('Saved status unavailable.'));
    api('/me/account/recent/'+eventId,{method:'PUT',csrf:account.csrf}).catch(()=>{});
  },[path,account.csrf,eventId]);
  async function toggle(){
    wait(true);
    fail('');
    set(!saved);
    try {await api(path,{method:saved?'DELETE':'PUT',csrf:account.csrf});}
    catch {set(saved);fail('Could not update saved events. Try again.');}
    finally {wait(false);}
  }
  return <div className="flex gap-4 items-center flex-wrap mb-5">
    <button className="link" aria-pressed={!!saved} disabled={pending||saved===null} onClick={toggle}>
      <Heart size={18} fill={saved?'currentColor':'none'}/>{saved?'Saved':'Save event'}
    </button>
    <a className="muted text-sm" href="?account=saved">Saved &amp; recent</a>
    {error && <span role="alert">{error}</span>}
  </div>;
}
