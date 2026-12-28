// A reporting failure must not stop a settlement or trigger a repeat charge.
export function heartbeat(pool,service,log) {
  const statement={payments:'SELECT ticketing.payment_heartbeat()',search:'SELECT ticketing.search_heartbeat()'}[service];
  let next=0;
  return async()=>{
    if(Date.now()<next) return;
    next=Date.now()+10000;
    try { await pool.query(statement); }
    catch { log({event:'heartbeat_failed',service}); }
  };
}
