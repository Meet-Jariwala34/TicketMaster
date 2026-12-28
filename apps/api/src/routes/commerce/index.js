import { paymentRoutes } from './payments.js';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { Problem } from '@ticketing/identity';
import { booking, reserve, previewCoupon, checkout, release, details, orders, activeHolds } from '@ticketing/booking';
import { signedIn, requireRole } from '../../middleware/security.js';
import { parse } from '../../middleware/input.js';

const id = z.uuid().toLowerCase();
const hold = z.strictObject({
  performanceId:id,
  seatIds:z.array(id).min(1).max(8).refine(ids=>new Set(ids).size===ids.length,'Choose each seat once'),
  expectedPriceVersion:z.int().positive().max(2147483647)
});
const couponCode=z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,40}$/);
const preview=z.strictObject({holdId:id,couponCode});
const order=preview.partial({couponCode:true});
const listing = z.strictObject({
  cursor:id.optional(),
  limit:z.string().regex(/^[1-9]\d?$/).transform(Number).pipe(z.int().max(50)).default(20)
});
const live = listing.extend({performanceId:id.optional()});

function key(req) {
  const value=req.get('Idempotency-Key');
  if (!value || !/^[A-Za-z0-9_.:-]{1,128}$/.test(value)) throw new Problem(400,'INVALID_IDEMPOTENCY_KEY');
  return value;
}

export function commerce(pool, auth, config) {
  const router=Router();
  const buyer=[signedIn(auth),requireRole('buyer')];
  const limit=rateLimit({
    windowMs:60000,limit:40,keyGenerator:req=>req.user.id,standardHeaders:'draft-8',legacyHeaders:false,
    handler:()=>{throw new Problem(429,'RATE_LIMITED');}
  });
  const handle = (work,status=200) => async (req,res)=>{
    try {
      const result=await booking(pool,req.user.id,db=>work(db,req));
      if (!result) throw new Problem(404,'NOT_FOUND');
      res.status(status).json(result);
    } catch (error) {
      if (/^TM(400|403|404|409)$/.test(error.code) && /^[A-Z_]+$/.test(error.message))
        throw new Problem(Number(error.code.slice(2)),error.message);
      if (['55P03','40001','40P01','57014'].includes(error.code)) {
        res.set('Retry-After','1');
        throw new Problem(503,'BOOKING_BUSY');
      }
      if (error.code==='23514') throw new Problem(409,'BOOKING_CHANGED');
      throw error;
    }
  };
  router.post('/holds',buyer,limit,handle((db,req)=>reserve(db,parse(hold,req.body),key(req)),201));
  router.get('/holds/:id',buyer,handle((db,req)=>details(db,parse(id,req.params.id),false)));
  router.delete('/holds/:id',buyer,limit,handle((db,req)=>release(db,parse(id,req.params.id))));
  router.get('/me/holds',buyer,handle((db,req)=>activeHolds(db,parse(live,req.query))));
  router.post('/coupons/preview',buyer,limit,handle((db,req)=>previewCoupon(db,parse(preview,req.body))));
  router.post('/orders',buyer,limit,handle((db,req)=>checkout(db,parse(order,req.body),key(req)),201));
  router.get('/orders/:id',buyer,handle((db,req)=>details(db,parse(id,req.params.id),true)));
  router.get('/me/orders',buyer,handle((db,req)=>orders(db,parse(listing,req.query))));
  paymentRoutes(router,{buyer,limit,handle,key,config});
  return router;
}
