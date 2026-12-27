import { elastic } from '@ticketing/discovery/adapters/elastic.js';
import { searchCache } from '@ticketing/discovery/adapters/cache.js';
import { project } from '@ticketing/discovery/adapters/postgres.js';

export function searchWorker(pool, env, log = () => {}) {
  const index = elastic(env);
  if (!index) throw Error('Missing ELASTICSEARCH_URL');
  const cache = searchCache(env);
  async function write(batch) {
    await index.write(await project(pool,batch));
    if (cache && !await cache.invalidate()) log({event:'cache_invalidation_deferred_to_ttl'});
  }
  async function drain() {
    const {rows} = await pool.query('SELECT * FROM ticketing.claim_search_jobs(50)');
    if (!rows.length) return 0;
    let ok = false;
    try {
      await write(rows);
      ok = true;
    } finally {
      const result = await pool.query('SELECT ticketing.finish_search_jobs($1,$2,$3) AS done',
        [rows.map(r=>r.job),rows.map(r=>r.token),ok]);
      log({event:'search_batch',ok,acknowledged:result.rows[0].done});
    }
    return rows.length;
  }
  async function rebuild() {
    let after = null, count = 0;
    do {
      const {rows} = await pool.query('SELECT * FROM ticketing.search_batch($1)',[after]);
      if (!rows.length) break;
      await write(rows);
      count+=rows.length;
      after=rows.at(-1).event_id;
    } while (after);
    log({event:'search_reconciled',count});
    return count;
  }
  return {ensure:index.ensure,drain,rebuild,close:()=>cache?.close()};
}
