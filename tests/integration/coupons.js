import {readFile} from 'node:fs/promises';
import {client} from './client.js';
import assert from 'node:assert/strict';
import {settle} from '@ticketing/payments/worker.js';

export async function checkCoupons(t,{db,pool,worker,buyer,owner,guest,show,event,key,read,config,origin,server,login}) {
  await db.query(`INSERT INTO offers(code,event_id,discount_bps,starts_at,ends_at)
    VALUES ('PAPER10',$1,1000,now()-interval '1 day',now()+interval '1 day'),
           ('CLOSED',NULL,1000,now()-interval '2 days',now()-interval '1 day'),
           ('SOON',NULL,1000,now()+interval '1 day',now()+interval '2 days'),
           ('OTHER','00000000-0000-4000-8000-000000000030',1000,now()-interval '1 day',now()+interval '1 day'),
           ('ROUND95',NULL,1,now()-interval '1 day',now()+interval '1 day'),
           ('FREE95',NULL,10000,now()-interval '1 day',now()+interval '1 day'),
           ('SURAT20',NULL,2000,now()-interval '1 day',now()+interval '1 day')`,[event.id]);
  const reserve=async()=>{
    const {items}=await buyer('GET','/performances/'+show.id+'/seats',200);
    return buyer('POST','/holds',201,{performanceId:show.id,expectedPriceVersion:1,
      seatIds:[items.find(s=>s.available).id]},key());
  };
  await t.test('Phase 9.5 replay public discovery and coupon Thunder collection',async()=>{
    const load=async part=>JSON.parse(await readFile(new URL('../thunder/phase9.5-'+part+'.json',import.meta.url)));
    const vars=Object.fromEntries((await load('local')).variables.map(v=>[v.name,v.value]));
    Object.assign(vars,login,{eventName:'Paper Skies',baseUrl:origin});
    const expand=value=>value.replace(/\{\{(\w+)\}\}/g,(_,key)=>vars[key]);
    const {send}=client(server,origin);
    for(const item of (await load('collection')).requests) {
      const headers=Object.fromEntries(item.headers.map(h=>[h.name.toLowerCase(),expand(h.value)]));
      const path=expand(item.url).slice((origin+'/api/v1').length);
      const result=await send(item.method,path,Number(item.tests[0].value),
        item.body?JSON.parse(expand(item.body.raw)):undefined,headers);
      if(result.csrfToken) vars.csrfToken=result.csrfToken;
      if(path.startsWith('/events?')) vars.performanceId=result.items[0].performanceId;
      if(path.startsWith('/performances/')) {
        vars.seatId=result.items.find(s=>s.available).id;
        vars.priceVersion=result.priceVersion;
      }
      if(path==='/holds') vars.holdId=result.id;
      if(path==='/orders' && result.id) {
        assert.equal(result.totalMinor,20000);
        if(vars.orderId) assert.equal(result.id,vars.orderId);
        vars.orderId=result.id;
      }
      if(item.method==='DELETE' && path.startsWith('/holds/')) assert.equal(result.orderStatus,'cancelled');
    }
  });
  await t.test('Phase 9.5 coupon eligibility, privacy, rounding, expiry and discounted payment',async()=>{
    const hold=await reserve();
    const preview='/coupons/preview';
    const data={holdId:hold.id,couponCode:' paper10 '};
    await guest('GET','/csrf',200);
    await guest('POST',preview,401,data);
    await owner('POST',preview,404,data);
    await buyer('POST',preview,403,data,{'x-csrf-token':'wrong'});
    await buyer('POST',preview,400,{...data,couponCode:'!?!!'});
    await buyer('POST','/orders',400,{...data,totalMinor:1},key());
    await assert.rejects(pool.query('SELECT * FROM ticketing.offers'),{code:'42501'});
    await assert.rejects(pool.query("SELECT ticketing.coupon_savings($1,'PAPER10')",[hold.id]),{code:'42501'});
    for (const couponCode of ['MISSING','CLOSED','SOON','OTHER'])
      assert.equal((await buyer('POST',preview,409,{...data,couponCode})).error,'COUPON_UNAVAILABLE');
    const rounded=await buyer('POST',preview,200,{...data,couponCode:'ROUND95'});
    assert.equal(rounded.couponDiscountMinor,3);
    await db.query("UPDATE offers SET ends_at=clock_timestamp() WHERE code='ROUND95'");
    assert.equal((await buyer('POST','/orders',409,{...data,couponCode:'ROUND95'},key())).error,'COUPON_UNAVAILABLE');
    const applied=await buyer('POST',preview,200,data);
    assert.deepEqual(applied,{holdId:hold.id,couponCode:'PAPER10',couponDiscountMinor:2500,
      subtotalMinor:25000,totalMinor:22500,currency:'INR'});
    assert.equal((await buyer('GET','/holds/'+hold.id,200)).totalMinor,25000);
    const headers=key();
    const [order,replay]=await Promise.all([buyer('POST','/orders',201,data,headers),
      buyer('POST','/orders',201,{...data,couponCode:'PAPER10'},headers)]);
    assert.deepEqual(replay,order);
    assert.equal(order.totalMinor,22500);
    assert.equal(order.couponCode,'PAPER10');
    assert.equal((await buyer('POST','/orders',409,{holdId:hold.id},headers)).error,'IDEMPOTENCY_CONFLICT');
    assert.equal((await buyer('POST','/orders',409,{holdId:hold.id},key())).error,'ORDER_ALREADY_PRICED');
    await buyer('POST',preview,409,data);
    await db.query("UPDATE offers SET ends_at=clock_timestamp() WHERE code='PAPER10'");
    await assert.rejects(db.query('UPDATE orders SET coupon_discount_minor=1 WHERE id=$1',[order.id]),{code:'23514'});
    const path='/orders/'+order.id+'/payment';
    const attempt=await buyer('POST',path,201,{},key());
    assert.equal(attempt.amountMinor,22500);
    await buyer('POST',path+'/simulate',202,{attemptId:attempt.id,outcome:'captured'});
    await settle(worker,config);
    const receipt=await buyer('GET','/orders/'+order.id,200);
    assert.equal(receipt.status,'confirmed');
    assert.equal(receipt.couponDiscountMinor,2500);
    assert.equal((await read()).net,'97500');
  });
  await t.test('Phase 9.5 fully discounted tickets settle without a payment attempt',async()=>{
    const hold=await reserve();
    const order=await buyer('POST','/orders',201,{holdId:hold.id,couponCode:'FREE95'},key());
    assert.equal(order.totalMinor,0);
    await buyer('POST','/orders/'+order.id+'/payment',201,{},key());
    await settle(worker,config,'free');
    await buyer('GET','/orders/'+order.id+'/tickets',200);
    assert.equal((await db.query('SELECT FROM payment_attempts WHERE order_id=$1',[order.id])).rowCount,0);
    assert.equal((await read()).sold,5);
    assert.equal((await read()).net,'97500');
  });
}
