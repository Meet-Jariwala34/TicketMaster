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
