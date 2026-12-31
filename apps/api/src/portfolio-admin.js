import {randomUUID} from 'node:crypto';
import {Router} from 'express';
import {rateLimit} from 'express-rate-limit';

// Public sample identity only. These cookies cannot authorize a staff or buyer route.
export function portfolioAdmin(pool) {
  const router=Router();
  const sessions=new Map();
  const cookie='__Host-demo-admin';
  const options={secure:true,httpOnly:true,sameSite:'strict',path:'/'};
  const ttl=30*60*1000;
  router.use((req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
  router.post('/login',rateLimit({windowMs:60000,limit:15}), (req,res)=>{
    if (req.body?.email!=='admin@example.test' || req.body?.password!=='TicketDemo17')
      return res.status(401).json({error:'INVALID_CREDENTIALS'});
    const now=Date.now();
    sessions.delete(req.cookies[cookie]);
    for (const [id,expiry] of sessions) {
      if (expiry>now && sessions.size<1000) break;
      sessions.delete(id);
    }
    const token=randomUUID();
    sessions.set(token,now+ttl);
    res.cookie(cookie,token,{...options,maxAge:ttl}).json({ok:true});
  });
  router.post('/logout',(req,res)=>{
    sessions.delete(req.cookies[cookie]);
    res.clearCookie(cookie,options).sendStatus(204);
  });
  router.get('/report',rateLimit({windowMs:60000,limit:60}),async(req,res)=>{
    const token=req.cookies[cookie];
    if (!(sessions.get(token)>Date.now())) {
      sessions.delete(token);
      return res.status(401).json({error:'LOGIN_REQUIRED'});
    }
    const {rows:[report]}=await pool.query(`
      SELECT d.*,
        (SELECT json_agg(e ORDER BY e.issued DESC,e.title) FROM ticketing.demo_admin_events e) AS events,
        (SELECT coalesce(json_agg(s ORDER BY s.created_at DESC),'[]')
          FROM (SELECT * FROM ticketing.demo_admin_sales ORDER BY created_at DESC LIMIT 25) s) AS sales,
        (SELECT coalesce(sum(commission),0) FROM ticketing.demo_admin_sales) AS commission,
        (SELECT coalesce(sum(coupon),0) FROM ticketing.demo_admin_sales) AS coupon
      FROM ticketing.demo_totals d`);
    res.json(report);
  });
  return router;
}
