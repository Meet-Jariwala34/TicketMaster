import React,{useEffect,useRef,useState} from 'react';
import {Camera,ImagePlus,ScanLine,CheckCircle2,XCircle,Clock3,MapPin,RefreshCw} from 'lucide-react';
import jsQR from 'jsqr';
import {api} from '../seat-picker/api';
import {explain,Loading,localTime,useStudio} from './shared';
import './admission.css';

const messages={
  INVALID_INPUT:'Unrecognized code. Use the full TicketMaster QR or entry code.',
  INVALID_TICKET:'Ticket invalid or for a different showtime.',
  ALREADY_ADMITTED:'Already checked in',
  ENTRY_TOO_EARLY:'Entry has not opened.',
  ENTRY_CLOSED:'Entry is closed.',
  RATE_LIMITED:'Too many scans. Wait a minute before trying again.',
  FORBIDDEN:'Your account cannot check in tickets.',
  NOT_FOUND:'Showtime unavailable to this account.'
};
const seat=item=>item.section+' · Row '+item.row+' · Seat '+item.label;
const time=(date,timeZone)=>new Date(date).toLocaleTimeString('en-IN',{timeZone,hour:'numeric',minute:'2-digit',second:'2-digit'});

// Decode in this tab. Neither uploaded photos nor camera frames leave the device.
function decode(source,width,height,max) {
  const scale=Math.min(1,max/Math.max(width,height));
  const canvas=document.createElement('canvas');
  canvas.width=Math.round(width*scale);
  canvas.height=Math.round(height*scale);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.fillStyle='white';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(source,0,0,canvas.width,canvas.height);
  const frame=ctx.getImageData(0,0,canvas.width,canvas.height);
  return jsQR(frame.data,frame.width,frame.height,{inversionAttempts:'dontInvert'})?.data;
}

function CameraReader({onRead,onStop}) {
  const video=useRef(null);
  useEffect(()=>{
    let active=true,stream,timer;
    function stop() {
      active=false;
      clearTimeout(timer);
      stream?.getTracks().forEach(track=>track.stop());
    }
    function hide() {
      if (document.hidden) {stop();onStop();}
    }
    function frame() {
      if (!active) return;
      const el=video.current;
      try {
        if (el.readyState>=2) {
          const code=decode(el,el.videoWidth,el.videoHeight,720);
          if (code) {stop();onRead(code);return;}
        }
      } catch {stop();onStop('Camera interrupted. Try again or choose a QR image.');return;}
      timer=setTimeout(frame,200);
    }
    async function start() {
      try {
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
        if (!active) return stop();
        video.current.srcObject=stream;
        await video.current.play();
        frame();
      } catch {
        if (active) onStop('Camera unavailable. Allow access on HTTPS or localhost, or choose a QR image.');
        stop();
      }
    }
    document.addEventListener('visibilitychange',hide);
    start();
    return ()=>{stop();document.removeEventListener('visibilitychange',hide);};
  },[]);
  return <>
    <div className="entry-video"><video muted playsInline ref={video} aria-label="Ticket camera"/></div>
    <button onClick={()=>onStop()}>Stop camera</button>
  </>;
}

function Reader({path,zone,refresh}) {
  const {account}=useStudio();
  const [camera,setCamera]=useState(false);
  const [result,setResult]=useState(null);
  const [busy,setBusy]=useState(false);
  const [warning,warn]=useState('');
  const file=useRef(null);
  const lock=useRef(false);
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  async function admit(code) {
    if (lock.current || !mounted.current) return;
    lock.current=true;
    setCamera(false);setBusy(true);warn('');
    try {
      const item=await api(path,{method:'POST',csrf:account.csrf,data:{code:code.trim()}});
      setResult({item});
    } catch (error) {
      setResult({error:messages[error.code] || 'No confirmation. Check attendance and scan again before allowing entry.'});
    } finally {
      setBusy(false);
      if (mounted.current) refresh();
    }
  }
  async function readFile(e) {
    const selected=e.target.files[0];
    e.target.value='';
    if (!selected) return;
    if (!['image/jpeg','image/png','image/webp'].includes(selected.type) || selected.size>5242880)
      return warn('Choose a JPEG, PNG or WebP up to 5 MB.');
    setBusy(true);warn('');
    let image;
    try {
      image=await createImageBitmap(selected);
      const code=decode(image,image.width,image.height,1600);
      if (code) return admit(code);
      warn('No QR found. Crop to one clear ticket code and try again.');
    } catch {warn('Could not read this image. Try another file.');}
    finally {image?.close();if (!lock.current) setBusy(false);}
  }
  if (result) return <>
    <div role="status" className={'entry-verdict '+(result.item?'accepted':'denied')}>
      {result.item?<><CheckCircle2/><h2>Entry confirmed</h2><strong>{seat(result.item)}</strong>
        <span>{time(result.item.usedAt,zone)}</span></>:<><XCircle/><h2>Do not admit</h2><strong>{result.error}</strong></>}
    </div>
    <button className="hs-primary" onClick={()=>{lock.current=false;setResult(null);}}>Next ticket</button>
  </>;
  if (busy) return <p role="status">Checking ticket…</p>;
  if (camera) return <CameraReader onRead={admit} onStop={msg=>{setCamera(false);warn(msg||'');}}/>;
  return <>
    <h2>Scan a ticket</h2>
    <p>Each valid scan checks in one person immediately. Confirm the showtime first.</p>
    <div className="entry-options">
      <button className="hs-primary" onClick={()=>{warn('');setCamera(true);}}><Camera/>Start camera</button>
      <button onClick={()=>file.current.click()}><ImagePlus/>Choose QR image</button>
      <input hidden ref={file} aria-label="Ticket QR image" type="file" accept="image/png,image/jpeg,image/webp" onChange={readFile}/>
    </div>
    {warning && <p role="alert">{warning}</p>}
    <form onSubmit={e=>{e.preventDefault();admit(e.currentTarget.elements.code.value);}}>
      <label>Full entry code<input name="code" type="password" autoComplete="off" required maxLength={128}
        placeholder="Paste code or use a USB scanner"/></label>
      <button type="submit"><ScanLine/>Check in ticket</button>
    </form>
    <small>Use the full code under the buyer’s QR. The short ticket ID is for reference only.</small>
  </>;
}

export default function Admission({id}) {
  const {base,revision,fail}=useStudio();
  const path=base+'/performances/'+id+'/admission';
  const [data,set]=useState(null);
  const [error,warn]=useState('');
  const [tick,reload]=useState(0);
  const refresh=()=>reload(n=>n+1);
  useEffect(()=>{
    const controller=new AbortController();
    let timer;
    async function poll(){
      try {
        const response=await api(path,{signal:controller.signal});
        if (!controller.signal.aborted) {set(response);warn('');}
      } catch(e) {
        if (controller.signal.aborted) return;
        if (e.status===401) return fail(e);
        if ([403,404].includes(e.status)) set(null);
        warn(explain(e));
        return;
      }
      if (!controller.signal.aborted) timer=setTimeout(poll,10000);
    }
    poll();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[path,tick,revision]);
  const retry=error && <div className="hs-error" role="alert">{error}<button onClick={refresh}>Retry attendance</button></div>;
  if (!data) return <><a href="#events">← Events</a>{retry || <Loading/>}</>;
  const open=data.state==='open';
  return <div className="entry">
    <a href={'#event/'+data.eventId}>← Back to event</a>
    <div className="hs-line"><h1>Ticket check-in</h1>
      <span className={'entry-state '+(open?'accepted':'')}>{open?'Entry open':data.state==='early'?'Opens later':'Entry closed'}</span>
    </div>
    <div className="entry-show">
      <h2>{data.title}</h2>
      <span><Clock3/>{localTime(data.startsAt,data.timeZone)} · {data.timeZone}</span>
      <span><MapPin/>{data.venue} · {data.hall}</span>
    </div>
    {retry}
    <div className="entry-grid">
      <section className="hs-box entry-reader">
        {open ? <Reader path={path} zone={data.timeZone} refresh={refresh}/> : <>
          <h2>{data.state==='early'?'Doors open '+localTime(data.opensAt,data.timeZone):'Check-in unavailable'}</h2>
          <p>Entry runs from two hours before showtime until {localTime(data.endsAt,data.timeZone)}. Paused and cancelled shows cannot admit guests.</p>
        </>}
      </section>
      <section className="hs-box">
        <div className="hs-line"><h2>Attendance</h2><button onClick={refresh} aria-label="Refresh attendance"><RefreshCw/></button></div>
        <div className="entry-count"><strong>{data.admitted}</strong> of {data.total} checked in</div>
        <progress aria-label="Attendance" value={data.admitted} max={data.total||1}/>
        <small>{data.total-data.admitted} remaining · {error?'Updates paused':'Refreshes every 10 seconds'}</small>
        <h3>Latest entries</h3>
        {!data.recent.length && <p>No one has checked in yet.</p>}
        {data.recent.map(item=><div key={JSON.stringify(item)} className="hs-line hs-item">
          <b>{seat(item)}</b><small>{time(item.usedAt,data.timeZone)}</small></div>)}
      </section>
    </div>
  </div>;
}
