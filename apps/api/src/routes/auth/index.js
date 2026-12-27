import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { Problem } from '@ticketing/identity';
import { requireRole } from '../../middleware/security.js';

const email=z.string().trim().toLowerCase().max(320).email();
const password=z.string().min(12).max(128);
function body(req,shape) {
  const result=z.strictObject(shape).safeParse(req.body);
  if (result.success) return result.data;
  const error=new Problem(400,'INVALID_INPUT');
  error.fields=result.error.issues.map(i=>({field:i.path.join('.')||'body',reason:i.code}));
  throw error;
}

export function routes(auth,security,deliver,log) {
  const router=Router();
  const limit=rateLimit({windowMs:60000,limit:20,standardHeaders:'draft-8',legacyHeaders:false,
    handler:()=>{throw new Problem(429,'RATE_LIMITED')}});
  const signedIn=async(req,res,next)=>{req.user=await auth.user(req.tokens.access);next()};
  router.get('/csrf',(req,res)=>res.json(security.issue(req,res)));
  router.post('/users',limit,async(req,res)=>{
    const id=await auth.register(body(req,{name:z.string().trim().min(1).max(120),email,password}));
    res.status(201).json({id});
  });
  router.post('/sessions',limit,async(req,res)=>{
    const tokens=await auth.login(body(req,{email,password:z.string().min(1).max(128)}));
    res.json(security.issue(req,res,tokens));
  });
  router.post('/sessions/refresh',limit,async(req,res)=>{
    const pair=await auth.rotate(req.tokens.refresh);
    res.json(security.issue(req,res,pair));
  });
  router.delete('/sessions/current',async(req,res)=>{
    await auth.logout(req.tokens);
    security.clear(res);
    res.status(204).end();
  });
  router.get('/me',signedIn,(req,res)=>res.json(req.user));
  router.get('/users/:id',signedIn,(req,res)=>{
    if (req.user.id!==req.params.id) throw new Problem(403,'FORBIDDEN');
    res.json(req.user);
  });
  router.get('/admin/access',signedIn,requireRole('admin'),(req,res)=>res.json({allowed:true}));
  router.post('/password-resets',limit,async(req,res)=>{
    const {email:address}=body(req,{email});
    const key=await auth.requestReset(address);
    res.status(202).json({accepted:true});
    if (key) {
      try { await deliver(address,key); }
      catch { log({event:'reset_delivery_failed',requestId:req.id}); }
    }
  });
  router.post('/password-resets/confirm',limit,async(req,res)=>{
    await auth.reset(body(req,{password,token:z.string().regex(/^[A-Za-z0-9_-]{43}$/)}));
    security.clear(res);
    res.status(204).end();
  });
  return router;
}
