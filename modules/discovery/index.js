import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { child } from '@ticketing/platform/telemetry/tracing.js';
import { listings, checkPublication } from './adapters/postgres.js';
import { elastic } from './adapters/elastic.js';
import { searchCache } from './adapters/cache.js';

export class SearchError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// Cursors are short lived and bound to the filters, sort order and page size.
function cursors(secret) {
  const sign = value => createHmac('sha256', secret).update('discovery:v2:'+value).digest();
  return {
    encode(hash, position) {
      if (!position) return null;
      const data = Buffer.from(JSON.stringify({hash,expires:Date.now()+75000,position})).toString('base64url');
      return data+'.'+sign(data).toString('base64url');
    },
    decode(hash, cursor) {
      if (!cursor) return null;
      const [data, signature] = cursor.split('.');
      const mac = sign(data);
      const received = Buffer.from(signature,'base64url');
      if (received.length!==mac.length || !timingSafeEqual(mac, received)) throw new SearchError(400,'INVALID_CURSOR');
      const value = JSON.parse(Buffer.from(data,'base64url'));
      if (value.hash!==hash) throw new SearchError(400,'INVALID_CURSOR');
      if (value.expires<=Date.now()) throw new SearchError(410,'CURSOR_EXPIRED');
      return value.position;
    }
  };
}

export function discovery({pool, secret, env = {}, log = () => {}}) {
  const index = elastic(env);
  const cache = index && searchCache(env);
  const codec = cursors(secret);
  const pending = new Map();
  const fallbackReads=new Map();
  let failures = 0, retryAt = 0;
  async function resolve(q, position) {
    const {ids,next} = await child('elastic.search',()=>index.search(q,position));
    const rows = await child('postgres.listings',()=>listings(pool,q,ids));
    return {items:rows.map(({ranking,instant,...card})=>card), next};
  }
  async function candidates(q, hash, position) {
    if (position) return {...await resolve(q,position),cache:'bypass'};
    const entry = cache && await child('redis.read',()=>cache.read(hash));
    // Even a cached empty result must yield to an unindexed publication.
    const {lag,visible}=await child('postgres.visibility',()=>checkPublication(pool,entry?.result?.items));
    if (lag) return null;
    if (entry?.result && visible) {
      return {...entry.result,cache:'hit'};
    }
    if (!pending.has(hash)) {
      if (pending.size>=64) throw new SearchError(503,'SEARCH_BUSY');
      const request = resolve(q).then(async result => {
        if (entry) await cache.put(entry.entry,result);
        return {...result,cache:entry ? 'miss' : 'bypass'};
      });
      pending.set(hash,request.finally(()=>pending.delete(hash)));
    }
    return pending.get(hash);
  }
  async function search({cursor,...q}) {
    const hash = createHash('sha256').update(JSON.stringify(q)).digest('hex');
    const position = codec.decode(hash,cursor);
    let hit;
    if (index && !position?.pg && retryAt<=Date.now()) {
      try {
        // Keep PIT pagination on its original snapshot. Fresh searches use the
        // primary until the search worker acknowledges outstanding publications.
        hit = await candidates(q,hash,position);
        failures = 0;
      } catch (error) {
        if (error instanceof SearchError) throw error;
        if (position && error.status===404) throw new SearchError(410,'CURSOR_EXPIRED');
        if (++failures>=3) retryAt=Date.now()+5000;
        log({event:'search_fallback', status:error.status || 'unavailable'});
      }
    }
    if (hit) return {items:hit.items,nextCursor:codec.encode(hash,hit.next),source:'elasticsearch',cache:hit.cache};
    if (position?.pit) throw new SearchError(503,'SEARCH_UNAVAILABLE');
    // Coalesce identical public reads during index lag or an outage. Bound
    // distinct in-flight queries per process, including each pagination cursor.
    const key=hash+':'+(cursor || '');
    if (!fallbackReads.has(key)) {
      if (fallbackReads.size>=4) throw new SearchError(503,'SEARCH_BUSY');
      const read=child('postgres.listings',()=>listings(pool,q,null,position?.pg)).then(rows=>{
        const last=rows[q.limit-1];
        const next=rows.length>q.limit ? {pg:[last.ranking,last.instant,last.id]} : null;
        const items=rows.slice(0,q.limit).map(({ranking,instant,...card})=>card);
        return {items,nextCursor:codec.encode(hash,next),source:'postgres',cache:'bypass'};
      });
      fallbackReads.set(key,read.finally(()=>fallbackReads.delete(key)));
    }
    return fallbackReads.get(key);
  }
  return {search,close:()=>cache?.close()};
}
