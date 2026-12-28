import {test} from 'node:test';
import assert from 'node:assert/strict';
import {discovery} from '../../modules/discovery/index.js';

test('Identical fallback searches share one read, other filters retain a four-query limit',async()=>{
  const queries=[];
  const pool={query:()=>new Promise((resolve,reject)=>queries.push({resolve,reject}))};
  const api=discovery({pool,secret:'isolated-test'});
  const search=city=>api.search({city,sort:'soonest',limit:6});
  const same=Array.from({length:8},()=>search('surat'));
  assert.equal(queries.length,1);
  const more=['pune','mumbai','delhi'].map(search);
  assert.equal(queries.length,4);
  await assert.rejects(search('kolkata'),{status:503,message:'SEARCH_BUSY'});
  queries[0].resolve({rows:[{id:'example'}]});
  for(const result of await Promise.all(same)) assert.equal(result.items[0].id,'example');
  const failed=search('kolkata');
  queries[4].reject(Error('offline'));
  await assert.rejects(failed,/offline/);
  const retried=search('kolkata');
  assert.equal(queries.length,6);
  for(const query of queries) query.resolve({rows:[]});
  for(const page of await Promise.all([...more,retried])) assert.deepEqual(page.items,[]);
});

test('Seat reads share only identical pages waiting before SQL dispatch',async()=>{
  const {seatReader}=await import('@ticketing/catalog');
  const pending=[];
  const read=seatReader({query:()=>new Promise((resolve,reject)=>pending.push({resolve,reject}))});
  const page={limit:20,section:'Floor'};
  const first=read('show',page);
  assert.equal(first,read('show',{...page}));
  const other=[read('other',page),read('show',{...page,limit:5}),
    read('show',{...page,cursor:'next'}),read('show',{...page,section:'Balcony'})];
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(pending.length,5);
  const next=read('show',page);
  assert.notEqual(first,next);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(pending.length,6);
  pending[5].resolve({rows:[{price_version:2,items:[{available:false}]}]});
  assert.equal((await next).items[0].available,false);
  for (const query of pending.slice(0,5)) query.resolve({rows:[]});
  await Promise.all([first,...other]);
  const failure=read('show',page);
  await new Promise(resolve=>setImmediate(resolve));
  pending[6].reject(Error('offline'));
  await assert.rejects(failure,/offline/);
  const retry=read('show',page);
  await new Promise(resolve=>setImmediate(resolve));
  pending[7].resolve({rows:[]});
  assert.equal(await retry,undefined);
});
