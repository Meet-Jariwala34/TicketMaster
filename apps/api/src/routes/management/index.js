import {draftBody,prepareThumbnail,saveDraft} from './thumbnail.js';
import { child } from '@ticketing/platform/telemetry/tracing.js';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { Problem } from '@ticketing/identity';
import { withActor } from '@ticketing/platform/postgres/index.js';
import * as hosts from '@ticketing/hosts';
import * as catalog from '@ticketing/catalog';
import { signedIn } from '../../middleware/security.js';
import { parse } from '../../middleware/input.js';
import * as schema from './schemas.js';

function databaseProblem(error) {
  if (/^TM(400|403|404|409)$/.test(error.code) && /^[A-Z_]+$/.test(error.message)) {
    return new Problem(Number(error.code.slice(2)), error.message);
  }
  if (error.code === '23505') return new Problem(409, 'ALREADY_EXISTS');
  if (['23514','22007','22008','22009'].includes(error.code)) return new Problem(400, 'INVALID_INPUT');
  return error;
}

export function management(pool, auth) {
  const router = Router();
  const session = signedIn(auth);
  const readSeats = catalog.seatReader(pool);
  const writes = rateLimit({
    windowMs: 60000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: () => { throw new Problem(429, 'RATE_LIMITED'); }
  });
  for (const key of ['hostId', 'userId', 'venueId', 'mapId', 'eventId', 'performanceId']) {
    router.param(key, (req, res, next, value) => {
      parse(schema.id, value);
      next();
    });
  }

  // Guest routes deliberately ignore session cookies, even for the event owner.
  function handle(work, status = 200) {
    return async (req, res) => {
      try {
        const result = await withActor(pool, req.user?.id, db => work(db, req.params, req));
        if (result === undefined) throw new Problem(404, 'NOT_FOUND');
        if (status === 204) res.status(status).end();
        else res.status(status).json(result);
      } catch (error) {
        throw databaseProblem(error);
      }
    };
  }
  const page = req => parse(schema.list, req.query);
  const version = req => parse(schema.deleteVersion, req.query).expectedVersion;
  const memberList = query => handle(async (db, {hostId}, req) => {
    if (!await hosts.myHost(db, hostId)) return undefined;
    return query(db, hostId, page(req));
  });

  async function thumbnail(req,res) {
    const {eventId,hostId}=req.params;
    const {rows:[row]}=await withActor(pool,req.user?.id,db=>db.query(
      `SELECT t.image FROM event_thumbnails t JOIN events e ON e.id=t.event_id
       WHERE e.id=$1 AND e.poster_asset_id=$2 AND ($3::uuid IS NULL OR e.host_id=$3)`,
      [eventId,req.params.asset,hostId??null]));
    if (!row) throw new Problem(404,'NOT_FOUND');
    res.set('Cache-Control',hostId?'private, no-store':'public, max-age=60').type('image/webp').send(row.image);
  }
  router.get('/events/:eventId/thumbnail/:asset',thumbnail);
  router.get('/hosts/:hostId/events/:eventId/thumbnail/:asset',session,thumbnail);
  router.get('/events/:eventId', handle((db, p) => catalog.publicEvent(db, p.eventId)));
  router.get('/events/:eventId/performances', handle((db, p, req) => catalog.showtimes(db, p.eventId, page(req))));

  // One read from schema-qualified, actor-independent security-barrier views.
  // Never cache availability. The reservation function still locks the inventory.
  router.get('/performances/:performanceId/seats', async (req,res)=>{
    const query=parse(schema.seatList, req.query);
    const result=await child('postgres.seats',()=>readSeats(req.params.performanceId,query));
    if (!result) throw new Problem(404,'NOT_FOUND');
    res.json(result);
  });

  const gate='/hosts/:hostId/performances/:performanceId/admission';
  const scans=rateLimit({
    windowMs:60000,limit:120,keyGenerator:req=>req.user.id,standardHeaders:'draft-8',legacyHeaders:false,
    handler:()=>{throw new Problem(429,'RATE_LIMITED');}
  });
  const fresh=(req,res,next)=>{res.set('Cache-Control','private, no-store');next();};
  router.get(gate,session,fresh,scans,handle((db,p)=>hosts.admission(db,p.hostId,p.performanceId)));
  router.post(gate,session,fresh,scans,handle((db,p,req)=>
    hosts.admission(db,p.hostId,p.performanceId,parse(schema.admission,req.body).code)));

  router.get('/hosts/:hostId/overview', session, handle((db,p) => hosts.overview(db,p.hostId)));
  router.get('/hosts/:hostId/events/:eventId/report', session, handle((db,p) =>
    hosts.eventReport(db,p.hostId,p.eventId)));
  router.get('/hosts/:hostId/performances/:performanceId/bookings', session, handle((db,p,req) =>
    hosts.bookings(db,p.hostId,p.performanceId,page(req))));

  router.get('/me/hosts', session, handle((db, p, req) => hosts.myHosts(db, page(req))));
  router.get('/hosts/:hostId', session, handle((db, p) => hosts.myHost(db, p.hostId)));
  router.post('/hosts', writes, session, handle((db, p, req) => {
    if (!req.app.locals.operations.registration) throw new Problem(503,'REGISTRATION_PAUSED');
    return hosts.createHost(db, parse(schema.host, req.body));
  }, 201));
  router.patch('/hosts/:hostId', writes, session, handle((db, p, req) =>
    hosts.updateHost(db, p.hostId, parse(schema.profile, req.body))));
  router.get('/hosts/:hostId/members', session, memberList(hosts.members));
  router.put('/hosts/:hostId/members/:userId', writes, session, handle((db, p, req) =>
    hosts.setRole(db, p.hostId, p.userId, parse(schema.member, req.body).role)));
  router.delete('/hosts/:hostId/members/:userId', writes, session, handle((db, p) =>
    hosts.setRole(db, p.hostId, p.userId, null), 204));

  router.get('/hosts/:hostId/maps/:mapId', session, handle((db,p) =>
    catalog.planRows(db,p.hostId,p.mapId)));
  router.get('/hosts/:hostId/venues', session, memberList(catalog.venues));
  router.post('/hosts/:hostId/venues', writes, session, handle((db, p, req) =>
    catalog.createVenue(db, p.hostId, parse(schema.venue, req.body)), 201));
  router.patch('/venues/:venueId', writes, session, handle((db, p, req) =>
    catalog.editVenue(db, p.venueId, parse(schema.venuePatch, req.body))));
  router.post('/venues/:venueId/halls', writes, session, handle((db, p, req) =>
    catalog.addHall(db, p.venueId, parse(schema.hall, req.body)), 201));

  router.get('/hosts/:hostId/events', session, memberList(catalog.events));
  router.get('/hosts/:hostId/events/:eventId', session, handle((db, p) =>
    catalog.managedEvent(db, p.hostId, p.eventId)));
  router.post('/hosts/:hostId/events', writes, session, draftBody,prepareThumbnail,handle((db, p, req) =>
    saveDraft(db,req,()=>catalog.createEvent(db, p.hostId, parse(schema.event, req.body))), 201));
  router.patch('/events/:eventId', writes, session, draftBody,prepareThumbnail,handle((db, p, req) =>
    saveDraft(db,req,()=>catalog.editEvent(db, p.eventId, parse(schema.eventPatch, req.body)))));
  router.post('/events/:eventId/performances', writes, session, handle((db, p, req) =>
    catalog.schedule(db, p.eventId, parse(schema.performance, req.body)), 201));
  router.delete('/events/:eventId/performances/:performanceId', writes, session, handle((db, p, req) =>
    catalog.removePerformance(db, p.eventId, version(req), p.performanceId)));
  router.delete('/events/:eventId', writes, session, handle((db, p, req) =>
    catalog.archive(db, p.eventId, version(req))));
  router.post('/events/:eventId/publish', writes, session, handle((db, p, req) =>
    catalog.publish(db, p.eventId, parse(schema.version, req.body).expectedVersion)));
  return router;
}
