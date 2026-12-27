import { createClient } from '@redis/client';
import { randomUUID } from 'node:crypto';

export function searchCache(env) {
  if (!env.REDIS_URL) return null;
  const namespace = 'discovery:v3:'+(env.SEARCH_INDEX || 'ticketing-events-v2')+':';
  const key = namespace+'generation';
  const client = createClient({
    url:env.REDIS_URL, disableOfflineQueue:true, commandsQueueMaxLength:128,
    socket:{connectTimeout:750, reconnectStrategy:n=>Math.min(5000,100*2**Math.min(n,6))}
  });
  client.on('error',()=>{}); // Optional cache. A bypass is reported in the API response.
  void client.connect().catch(()=>{});
  const commands = () => client.withCommandOptions({abortSignal:AbortSignal.timeout(100)});
  return {
    async read(hash) {
      if (!client.isReady) return null;
      try {
        const address = namespace+hash;
        const [generation,encoded] = await commands().mGet([key,address]);
        const cached = encoded && JSON.parse(encoded);
        const result = cached?.generation===generation ? cached.result : null;
        return {entry:{address,generation},result};
      } catch { return null; }
    },
    async put(entry, result) {
      try { await commands().set(entry.address,JSON.stringify({generation:entry.generation,result}),{EX:12+Math.floor(Math.random()*5)}); }
      catch { /* A public read can proceed without caching. */ }
    },
    async invalidate() {
      if (!client.isReady) return false;
      try { await commands().set(key,randomUUID()); return true; }
      catch { return false; }
    },
    close() { if (client.isOpen) client.destroy(); }
  };
}
