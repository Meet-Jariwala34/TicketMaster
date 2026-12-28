import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import pg from 'pg';
import sharp from 'sharp';
import {client} from './client.js';
import {createApp} from '../../apps/api/src/app.js';

export async function checkAccount(t,owner,role,url) {
  for(const seed of ['booking','discovery'])
    await owner.query(await readFile(new URL('../../db/postgres/seeds/'+seed+'.sql',import.meta.url),'utf8'));
  const pool=new pg.Pool({connectionString:url,options:'-c role='+role,max:4});
  const server=createServer().listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const app=await createApp({pool,origin,localPreview:true,secret:randomUUID(),log:()=>{}});
  server.on('request',app);
  t.after(async()=>{
    server.close();
    app.locals.closeSearch();
    await app.locals.operations.shutdown();
    await pool.end();
  });
  const a=client(server,origin),b=client(server,origin),other=client(server,origin);
  const path='/me/account',event='00000000-0000-4000-8000-000000000060';
  const email='phase12@example.test',password=randomUUID();
  const login=async(c,email,create)=>{
    await c.send('GET','/csrf',200);
    if(create) await c.send('POST','/users',201,{email,name:'Account test',password});
    await c.send('POST','/sessions',200,{email,password});
  };
  await a.send('GET',path,401);
  await login(a,email,true);
  await login(b,email,false);
  await login(other,'another12@example.test',true);
  const {send}=a;
  const {email:address,hasPhoto,...data}=await send('GET',path,200);
  assert.equal(address,email);
  assert.equal(data.remember,false);
  await send('PUT',path+'/recent/'+event,204);
  assert.deepEqual(await send('GET',path+'/feed',200),{items:[],recent:[]});
  await send('PUT',path,403,data,{'x-csrf-token':''});
  await send('PUT',path,400,{...data,roles:['admin']});
  await send('PUT',path,400,{...data,birthday:'2999-01-01'});
  const saved=await send('PUT',path,200,{...data,name:'Mira',city:'Surat',interests:['Concert'],
    genres:['pop'],languages:['hindi'],personalized:true,remember:true,reminders:true});
  assert.equal(saved.name,'Mira');
  await send('PUT',path,409,data);
  for(let i=0;i<2;i++) await send('PUT',path+'/recent/'+event,204);
  const feed=await send('GET',path+'/feed',200);
  assert.equal(feed.recent.length,1);
  assert.equal(feed.recent[0].id,event);
  assert.equal(feed.items[0].category.toLowerCase(),'concert');
  assert.ok(feed.items.some(e=>e.id===event));
  assert.equal(new Set(feed.items.map(e=>e.id)).size,feed.items.length);
  assert.deepEqual(await other.send('GET',path+'/feed',200),{items:[],recent:[]});
  await send('PUT','/me/favorites/'+event,200);
  assert.ok((await send('GET','/me/favorites',200)).items.some(e=>e.id===event));
  const photo=origin+'/api/v1'+path+'/photo';
  const upload=body=>fetch(photo,{method:'PUT',body,headers:{origin,cookie:a.cookies(),'x-csrf-token':a.csrf,'content-type':'image/png'}});
  assert.equal((await upload('abc')).status,415);
  assert.equal((await upload(Buffer.alloc(2100000))).status,413);
  const png=await sharp({create:{width:80,height:120,channels:3,background:'teal'}}).png().toBuffer();
  assert.equal((await upload(png)).status,204);
  const response=await fetch(photo,{headers:{cookie:a.cookies()}});
  assert.equal(response.headers.get('content-type'),'image/webp');
  const meta=await sharp(Buffer.from(await response.arrayBuffer())).metadata();
  assert.equal(meta.width,160);
  await other.send('GET',path+'/photo',404);
  await send('DELETE',path+'/photo',204);
  await send('GET',path+'/photo',404);
  const sessions=await send('GET',path+'/sessions',200);
  const sid=sessions.items.find(s=>!s.current).id;
  await other.send('DELETE',path+'/sessions/'+sid,404);
  await send('DELETE',path+'/sessions/'+sid,200);
  await b.send('GET','/me',401);
  const show=feed.items.find(e=>e.id===event);
  const seats=await send('GET','/performances/'+show.performanceId+'/seats',200);
  const held=await send('POST','/holds',201,{performanceId:show.performanceId,
    expectedPriceVersion:seats.priceVersion,seatIds:[seats.items.find(s=>s.available).id]},
    {'Idempotency-Key':randomUUID()});
  await send('DELETE',path,409,{confirm:'DELETE',password});
  await send('DELETE','/holds/'+held.id,200);
  await send('PUT',path,200,{...data,revision:saved.revision});
  assert.deepEqual((await send('GET',path+'/feed',200)).recent,[]);
  await send('DELETE',path,401,{confirm:'DELETE',password:'incorrect'});
  await send('DELETE',path,204,{confirm:'DELETE',password});
  await send('GET',path,401);
  await send('GET','/csrf',200);
  await send('POST','/sessions',401,{email,password});
  assert.equal((await owner.query('SELECT FROM users WHERE email=$1',[email])).rowCount,0);
  await t.test('Replay the 15 Phase 12 Thunder Client requests',async()=>{
    const read=async part=>JSON.parse(await readFile(new URL('../thunder/phase12-'+part+'.json',import.meta.url)));
    const vars=Object.fromEntries((await read('local')).variables.map(v=>[v.name,v.value]));
    Object.assign(vars,{password,baseUrl:origin});
    const expand=value=>value.replace(/\{\{(\w+)\}\}/g,(_,key)=>vars[key]);
    const buyer=client(server,origin);
    for (const item of (await read('collection')).requests) {
      const headers=Object.fromEntries(item.headers.map(h=>[h.name.toLowerCase(),expand(h.value)]));
      const path=expand(item.url).slice((origin+'/api/v1').length);
      const result=await buyer.send(item.method,path,Number(item.tests[0].value),
        item.body?JSON.parse(expand(item.body.raw)):undefined,headers);
      if(result.csrfToken) vars.csrfToken=result.csrfToken;
    }
    await owner.query(await readFile(new URL('../../db/postgres/inspect-account.sql',import.meta.url),'utf8'));
  });
  if(process.env.DESIGN_BROWSER==='1') {
    const {review}=await import('../e2e/design.cjs');
    await review(origin);
  }
  if(process.env.ACCOUNT_BROWSER==='1') {
    const {review}=await import('../e2e/account.cjs');
    await review(origin,png);
  }
}
