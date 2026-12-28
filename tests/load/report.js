import {mkdir,writeFile} from 'node:fs/promises';

const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const list=items=>Object.entries(items).map(([name,count])=>escape(name)+' · '+count).join(' &nbsp; / &nbsp; ');

export async function writeReport(report) {
  await mkdir('test-results',{recursive:true});
  const {at,release,traffic,sources,rows,conflicts,replays,races,tickets}=report;
  const successes=rows.reduce((sum,r)=>sum+r.success,0);
  const missed=rows.filter(r=>r.p95>r.target).length;
  const peak=Math.max(...Object.values(traffic));
  const display=n=>n.toFixed(2);
  const cards=[
    ['Measured calls',successes+conflicts,successes+' successful · '+conflicts+' expected conflicts'],
    ['Single-seat races',races+' / '+races,'One winner in each race'],
    ['Order retries',replays,'All returned the original order'],
    ['Above p95 target',missed+' / '+rows.length,'Measured batches over target']
  ];
  const html=`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TicketMaster · Load test report</title>
<style>
*{box-sizing:border-box}body{--bg:#f4f6fa;--paper:#fff;--ink:#201e37;--muted:#615f75;--line:#e5e6ee;--accent:#6039cf;--ok:#007258;--late:#99430e;margin:0;color:var(--ink);background:var(--bg);font:15px/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums}
main{width:min(1130px,94%);margin:auto;padding:30px 0}header,.pair{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
header{padding-bottom:20px;border-bottom:1px solid var(--line)}header strong{color:var(--accent);font-size:20px;letter-spacing:-.6px}
h1{font-size:clamp(28px,4vw,40px);letter-spacing:-.05em;margin:22px 0 3px}h2{font-size:19px;letter-spacing:-.03em;margin:0}
p,small,time{margin:3px 0;color:var(--muted)}article,section{border:1px solid var(--line);border-radius:15px;background:var(--paper);padding:20px;margin:18px 0}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-top:24px}article{margin:0}article b{display:block;font-size:31px;letter-spacing:-1px;margin:3px 0}
article:first-child{background:#5130b3;color:white}article:first-child small{color:#e6dfff}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-top:12px}.bar{display:grid;grid-template-columns:95px 1fr 45px;align-items:center;gap:12px;padding:6px 0;font-size:14px}
.bar span{height:9px;border-radius:5px;background:var(--line)}i{display:block;height:100%;background:var(--accent);border-radius:5px}
.scroll{overflow:auto}table{width:100%;border-collapse:collapse;white-space:nowrap;font-size:14px;margin-top:12px}th,td{padding:10px 8px;text-align:right;border-bottom:1px solid var(--line)}
th:first-child,td:first-child{text-align:left}thead{color:var(--muted)}td:last-child{color:var(--ok);font-weight:700}td.late:last-child{color:var(--late)}
label{font-size:14px;cursor:pointer}input{accent-color:var(--accent)}.notes{margin-top:14px;font-size:13px}tr[hidden]{display:none}
@media(max-width:800px){.cards{grid-template-columns:1fr 1fr}.grid{display:block}article,section{padding:14px}article b{font-size:26px}}
@media(prefers-color-scheme:dark){body{--bg:#151321;--paper:#211f31;--ink:#f9f7ff;--muted:#c3bddb;--line:#38354b;--accent:#bea9ff;--ok:#69dfba;--late:#ffc090}}
</style></head><body><main>
<header><strong>TicketMaster</strong><time>${escape(at.slice(0,19).replace('T',' '))} UTC</time></header>
<h1>Load test results</h1>
<p>${release==='local'?'Two Express listeners · One Node.js process · PostgreSQL':'Docker staging · HAProxy · '+escape(release)} · Synthetic traffic</p>
<div class="cards">${cards.map(([name,n,hint])=>'<article>'+name+'<b>'+n+'</b><small>'+hint+'</small></article>').join('')}</div>
<section><div class="pair"><h2>Requests per API instance</h2><small>Includes setup, retries and cleanup</small></div>
<div class="grid">${Object.entries(traffic).sort().map(([name,count])=>'<div class="bar"><b>'+escape(name)+'</b><span><i style="width:'+count/peak*100+'%"></i></span>'+count+'</div>').join('')}</div>
<p class="notes">Search responses &nbsp; ${list(sources)}. ${tickets?'One simulated payment was confirmed and one ticket issued.':'No payment submitted.'}</p></section>
<section><div class="pair"><h2>Client latency in milliseconds</h2><label><input type="checkbox" id="missed"> Show only missed targets</label></div>
<p>Search and seat map target 10 ms. Holds and checkout target 100 ms.</p>
<div class="scroll" role="region" tabindex="0" aria-label="Timing results">
<table><thead><tr>${['Scenario','Concurrency','2xx','409','Successes/s','p50','p95','p99','p95 result'].map(x=>'<th>'+x+'</th>').join('')}</tr></thead><tbody>
${rows.map(r=>'<tr><th scope="row">'+escape(r.label)+'</th><td>'+r.parallel+'</td><td>'+r.success+'</td><td>'+r.conflicts+'</td><td>'+display(r.successfulRps)+'</td><td>'+display(r.p50)+'</td><td><b>'+display(r.p95)+'</b></td><td>'+display(r.p99)+'</td>'+(r.p95>r.target?'<td class="late">Over by '+display(r.p95-r.target)+'</td>':'<td>Met</td>')+'</tr>').join('')}
</tbody></table></div><p class="notes">Percentiles use successful responses only, including network and JSON decoding. In a race the only success is the winner. Small batches cannot establish production capacity. Expected 409 responses protect the seat.</p></section>
</main><script>document.querySelector('#missed').onchange=function(){for(const row of document.querySelectorAll('tbody tr')) row.hidden=this.checked&&!row.querySelector('.late')}</script></body></html>`;
  await Promise.all([writeFile('test-results/scaling.json',JSON.stringify(report,null,2)+'\n'),
    writeFile('test-results/scaling.html',html)]);
}
