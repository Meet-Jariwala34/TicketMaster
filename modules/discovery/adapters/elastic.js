import { readFile } from 'node:fs/promises';

export function elastic(env) {
  if (!env.ELASTICSEARCH_URL) return null;
  const url = new URL(env.ELASTICSEARCH_URL);
  const index = env.SEARCH_INDEX || 'ticketing-events-v2';
  if (!/^[a-z][a-z0-9_-]{1,80}$/.test(index)) throw Error('Invalid SEARCH_INDEX');
  const internal=env.NODE_ENV==='staging' && env.STAGE_CONTAINER==='1' && url.href==='http://elasticsearch:9200/';
  if (!internal && url.protocol !== 'https:' && (env.NODE_ENV === 'production' ||
      url.protocol !== 'http:' || !['127.0.0.1','localhost'].includes(url.hostname))) {
    throw Error('Elasticsearch requires HTTPS outside local development');
  }
  const headers = env.ELASTICSEARCH_API_KEY ? {Authorization:'ApiKey '+env.ELASTICSEARCH_API_KEY} : {};
  async function call(method, path, data, timeout = 1500) {
    const bulk = typeof data === 'string';
    const response = await fetch(new URL(path,url), {
      method, signal:AbortSignal.timeout(timeout),
      headers: {...headers, 'content-type':bulk ? 'application/x-ndjson' : 'application/json'},
      body: bulk ? data : JSON.stringify(data)
    });
    const result = method==='HEAD' ? null : await response.json();
    if (!response.ok) throw Object.assign(Error('Search backend returned '+response.status), {status:response.status});
    return result;
  }
  return {
    async ensure() {
      try { await call('HEAD','/'+index); }
      catch (error) {
        if (error.status!==404) throw error;
        const mapping = JSON.parse(await readFile(new URL('../../../db/elasticsearch/events-v2.json',import.meta.url)));
        if (env.NODE_ENV==='production') mapping.settings.number_of_replicas=1;
        await call('PUT','/'+index,mapping,15000);
      }
    },
    async write(records) {
      const lines = records.flatMap(({doc,revision}) => [
        {index:{_id:doc.id,version:revision,version_type:'external_gte'}}, doc
      ]);
      const result = await call('POST','/'+index+'/_bulk?refresh=wait_for',
        lines.map(line=>JSON.stringify(line)).join('\n')+'\n',15000);
      // A delayed worker can lose a version race to a fresher projection.
      if (result.items.some(({index}) => index.status>=300 && index.status!==409)) throw Error('Bulk indexing failed');
    },
    async search(query, cursor) {
      const {id} = cursor ? {id:cursor.pit} : await call('POST','/'+index+'/_pit?keep_alive=2m');
      const result = await call('POST','/_search?allow_partial_search_results=false',{
        pit:{id,keep_alive:'2m'}, ...body(query), search_after:cursor?.after
      });
      if (result.timed_out) throw Error('Search timed out');
      const hits = result.hits.hits;
      const pit = result.pit_id || id;
      const more = hits.length>query.limit;
      // Continuations may share a snapshot with another cached first page.
      if (!more && !cursor) void call('DELETE','/_pit',{id:pit}).catch(()=>{});
      return {
        ids:hits.slice(0,query.limit).map(h=>h._id),
        next:more ? {pit,after:hits[query.limit-1].sort} : null
      };
    }
  };
}

function body(q) {
  const filters = [{range:{'shows.start':{gt:'now'}}},{range:{'shows.close':{gt:'now'}}}];
  // Match municipal qualifiers such as Surat (M Corp.) without matching Suratgarh.
  if (q.city) filters.push({bool:{should:[{term:{'shows.city':q.city}},
    {prefix:{'shows.city':q.city+' ('}}],minimum_should_match:1}});
  for (const [field,value] of [['day',q.date],['currency',q.currency]]) {
    if (value) filters.push({term:{['shows.'+field]:value}});
  }
  if (q.minPriceMinor!==undefined || q.maxPriceMinor!==undefined) {
    filters.push({range:{'shows.prices':{gte:q.minPriceMinor,lte:q.maxPriceMinor}}});
  }
  const show = {bool:{filter:filters}};
  const filter = [{term:{visible:true}},{nested:{path:'shows',query:show,score_mode:'none'}}];
  for (const key of ['category','hostId']) if (q[key]) filter.push({term:{[key]:q[key]}});
  for (const [field,tokens] of [['names',q.q],['host',q.host]]) {
    for (const token of tokens) filter.push({prefix:{[field]:token}});
  }
  const sort = q.sort==='trending' ? [{trend:'desc'}] : [];
  sort.push({'shows.start':{order:'asc',mode:'min',nested:{path:'shows',filter:show}}},{id:'asc'});
  return {query:{bool:{filter}},sort,size:q.limit+1,track_total_hits:false,_source:false,timeout:'800ms'};
}
