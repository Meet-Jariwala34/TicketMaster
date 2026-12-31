import {portfolioAdmin} from './portfolio-admin.js';
import {randomUUID} from 'node:crypto';
import {rateLimit} from 'express-rate-limit';
import {Router} from 'express';

export function portfolio(auth,guard,pool) {
  const router=Router();
  router.use('/demo/admin',portfolioAdmin(pool));
  router.post('/demo/guest',rateLimit({windowMs:60000,limit:6}),async(req,res)=>{
    const guest={name:'Demo guest',email:randomUUID()+'@example.test',password:randomUUID()};
    await auth.register(guest);
    const tokens=await auth.login(guest);
    res.json(guard.issue(req,res,tokens));
  });
  router.get('/demo/totals',rateLimit({windowMs:60000,limit:60}),async(req,res)=>{
    const {rows:[summary]}=await pool.query('SELECT * FROM ticketing.demo_totals');
    res.set('Cache-Control','no-store').json(summary);
  });
  // No public signup, mail, staff access or user-generated events on the shared demo.
  router.use(['/users','/password-resets','/admin'],(req,res)=>res.sendStatus(403));
  router.use('/hosts',(req,res,next)=>req.method==='GET'||(req.method==='POST' && req.path.endsWith('/admission'))?next():res.sendStatus(403));
  return router;
}
