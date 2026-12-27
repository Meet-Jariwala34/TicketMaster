import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { verify, record, start, state, simulate, tickets } from '@ticketing/payments';
import { Problem } from '@ticketing/identity';
import { parse } from '../../middleware/input.js';

// Mount before JSON parsing. A provider signature authenticates this one
// endpoint. The browser routes below still require session cookies and CSRF.
export function webhook(pool,config) {
  const router=express.Router();
  router.post('/'+config.mode,rateLimit({windowMs:60000,limit:300}),
    express.raw({type:'application/json',limit:'128kb',inflate:false}),async(req,res)=>{
      const signature=req.get(config.mode==='local'?'X-Payment-Signature':'Stripe-Signature');
      const event=verify(req.body,signature,config);
      if (!event) return res.sendStatus(204);
      try {
        const accepted=await record(pool,config.mode,event);
        res.status(200).json({accepted});
      } catch (error) {
        if (error.code==='TM409') throw new Problem(409,'EVENT_CONFLICT');
        throw error;
      }
    });
  return router;
}

export function paymentRoutes(router,{buyer,limit,handle,key,config}) {
  const path='/orders/:orderId/payment';
  const order=req=>parse(z.uuid(),req.params.orderId);
  router.get(path,buyer,handle(async(db,req)=>{
    const data=await state(db,order(req));
    return data && {...data,mode:config?.mode || null};
  }));
  if (!config) return;
  router.post(path,buyer,limit,handle((db,req)=>{
    parse(z.strictObject({}),req.body);
    return start(db,order(req),key(req),config.mode);
  },201));
  if (config.mode==='local') router.post(path+'/simulate',buyer,limit,handle((db,req)=>{
    const {attemptId,outcome}=parse(z.strictObject({attemptId:z.uuid(),outcome:z.enum(['captured','failed'])}),req.body);
    return simulate(db,order(req),attemptId,outcome,config);
  },202));
  router.get('/orders/:orderId/tickets',buyer,handle((db,req)=>tickets(db,order(req),config.signing)));
}
