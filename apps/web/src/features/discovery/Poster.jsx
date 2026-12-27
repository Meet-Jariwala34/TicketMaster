import React, { useId } from 'react';

// Local artwork for the review catalog. No third-party images or network requests.
const repeat = (count, draw) => Array.from({length:count},(_,i)=>draw(i));
function Stars() {
  return [[104,67,1],[239,25,.6],[291,107,.45],[320,52,1.2],[83,142,.65],[31,104,.5]].map(([x,y,k])=>
    <path key={x} transform={'translate('+x+' '+y+') scale('+k+')'} fill="#fffde8" d="M0 -15Q0 0 11 0Q0 0 0 15Q0 0 -11 0Q0 0 0 -15"/>);
}
function Concert({id}) {
  return <>
    <linearGradient id={id} x2="0" y2="1"><stop stopColor="#321260"/><stop offset=".55" stopColor="#d33377"/><stop offset="1" stopColor="#ff734a"/></linearGradient>
    <rect width="360" height="180" fill={'url(#'+id+')'}/>
    <circle cx="184" cy="100" r="72" fill="#ffb63d"/>
    <Stars/>
    {repeat(18,i=><path key={i} transform={'translate(0 '+i*5+')'} d="M-5 96 C73 44 115 158 218 105 S300 69 370 97V200H-5Z"
      fill="#321253" stroke={i%2?'#ff4c69':'#ff895b'} strokeWidth="2.6"/>)}
    <path d="M0 170Q70 145 146 160T360 139V186H0" fill="#260e45"/>
    {repeat(66,i=><g key={i} fill="#260e45" transform={'translate('+i*5.6+' '+(150+Math.sin(i*.3)*6+Math.cos(i*.11)*9)+')'}>
      <circle r={3+i%4}/><path d="M-8 40L-5 5Q0 0 5 5L8 40"/>
      {i%5===2 && <path d="M0 14L-9 -4L-12 -19M-12 -19l-3 -5M-12 -19l2 -6" stroke="#260e45" strokeWidth="3" fill="none" strokeLinecap="round"/>}
    </g>)}
  </>;
}
function Sports({id}) {
  return <>
    <rect width="360" height="180" fill="#005941"/>
    <path d="M-60 177L390 -68M-40 28L400 191M86 190L400 16" stroke="#b9edbd" strokeWidth="3" fill="none"/>
    <g transform="translate(212 86) rotate(-26)">
      {repeat(12,i=><path key={i} d={'M-'+(i*21%91+76)+' '+(i*8-45)+'H0'} stroke="#ddfa3d" strokeWidth={i%3+2}/>)}
      <circle cx="10" cy="14" r="63" fill="#00352e"/>
      <circle r="63" fill="#dfff3e"/>
      <clipPath id={id}><circle r="63"/></clipPath>
      <g clipPath={'url(#'+id+')'}>
        <path d="M-74 -32C-12 25 42 -38 0 -73M-14 79C-60 17 32 -15 70 37" stroke="white" strokeWidth="6" fill="none"/>
        <path d="M-70 15Q26 96 64 -17L66 73H-70" fill="#91d42d" opacity=".65"/>
      </g>
    </g>
  </>;
}
function Comedy({id}) {
  return <>
    <rect width="360" height="180" fill="#ffb62e"/>
    <pattern id={id} width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.3" fill="#ea6035"/></pattern>
    <path d="M0 120L107 0H300L360 123V180H0" fill={'url(#'+id+')'}/>
    <path fill="#fff6cf" d="M52 161L113 106L47 78L132 71L100 -4L165 43L183 -12L201 40L281 0L254 60L351 54L275 99L326 145L238 129L253 193L193 153L135 198L138 135Z"/>
    <g transform="translate(206 81) rotate(27)">
      <rect x="-34" y="-57" width="68" height="97" rx="33" fill="#272059" />
      {repeat(5,i=><path key={i} stroke="#ffa92f" strokeWidth="4" strokeLinecap="round" d={'M-31 '+(i*10-30)+'h18m26 0h18'}/>)}
      <path d="M-44 -12V7A44 44 0 0 0 44 7V-12M0 51V139" stroke="#272059" strokeWidth="8" fill="none" strokeLinecap="round"/>
    </g>
  </>;
}
function Theatre() {
  return <>
    <rect width="360" height="180" fill="#201043"/>
    <path d="M130 -20L230 -20L318 170H42Z" fill="#6459c6"/>
    <circle cx="185" cy="88" r="54" fill="#a3cbff"/><circle cx="203" cy="72" r="47" fill="#6459c6"/>
    <Stars/>
    {repeat(2,i=><g key={i} transform={i?'translate(360) scale(-1 1)':''}>
      {repeat(8,n=><path key={n} d={'M-10 0H'+(150-n*14)+'Q110 84 51 114Q76 123 86 190H-10'} fill={n%2?'#331666':'#4a2193'} stroke="#793ed7" strokeWidth="2"/>)}
    </g>)}
    <ellipse cx="180" cy="164" rx="130" ry="11" fill="#c3dfff"/>
  </>;
}
function Garden() {
  return <>
    <rect width="360" height="180" fill="#fb927b"/>
    {[[50,60,'#883c96'],[290,112,'#ff3c18'],[175,91,'#ffd557']].map(([x,y,color])=><g key={x} transform={'translate('+x+' '+y+')'}>
      {repeat(12,i=><ellipse key={i} rx="17" ry="42" cy="-43" transform={'rotate('+30*i+')'} fill={color} stroke="#482143" strokeWidth="1.8"/>)}
      <circle r="30" fill="#482143"/>
    </g>)}
  </>;
}
function Film() {
  return <>
    <rect width="360" height="180" fill="#12193c"/><Stars/>
    <g transform="translate(184 93) rotate(-20)">
      <circle r="64" fill="#fb8759"/>
      {repeat(7,i=><ellipse key={i} rx={103+i*7} ry={14+i*3} stroke="#b2c8ff" strokeWidth="2" fill="none"/>)}
      <path d="M-64 0A64 64 0 0 1 64 0" fill="#fb8759"/>
      <circle cx="111" cy="64" r="14" fill="#8ca9ff"/>
    </g>
  </>;
}
export function Poster({event}) {
  const id = useId();
  const type = event.category.toLowerCase();
  const Art = event.title==='Signal Garden' ? Garden :
    new Map([['sports',Sports],['match',Sports],['comedy',Comedy],['theatre',Theatre],['film',Film],['movie',Film]]).get(type) || Concert;
  return <svg aria-hidden="true" viewBox="0 0 360 180" className="block w-full"><Art id={id}/></svg>;
}
