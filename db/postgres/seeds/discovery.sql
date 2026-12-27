-- Local review fixtures only. Reuse the public management commands and seed
-- accounts so every sample has a real map, inventory and publication record.
DO $$
DECLARE
  org uuid := '00000000-0000-4000-8000-000000000015';
  manager uuid := '00000000-0000-4000-8000-000000000003';
  plan uuid; eid uuid; start_time timestamptz; fixture record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('local.discovery.seed'));
  PERFORM set_config('ticketing.actor_id',manager::text,true);
  INSERT INTO hosts(id,name,kind,status) VALUES(org,'Daylight Collective','organization','verified')
    ON CONFLICT DO NOTHING;
  INSERT INTO host_members(host_id,user_id,role) VALUES(org,manager,'owner') ON CONFLICT DO NOTHING;
  FOR fixture IN SELECT * FROM (VALUES
    ('Afterglow','Concert','Mira Sen','Surat','Foundry Hall',10,50000,3),
    ('Night Rally','Sports','Westside Racquets','Pune','Arena Nine',12,35000,1),
    ('Off Script','Comedy','Jay Rao','Mumbai','The Loft',14,60000,2),
    ('Blue Hour','Theatre','Nova Players','Surat','Foundry Hall',16,45000,0),
    ('Signal Garden','Concert','Kai Roy','Mumbai','The Loft',18,90000,1),
    ('Paper Planets','Film','Neel Kapoor','Pune','North Cinema',20,25000,0)
  ) AS f(title,category,artist,city,venue,days,price,stars) LOOP
    IF EXISTS (SELECT FROM events WHERE host_id=org AND title=fixture.title) THEN CONTINUE; END IF;
    SELECT sm.id INTO plan FROM seat_maps sm JOIN halls h ON h.id=sm.hall_id
      JOIN venues v ON v.id=h.venue_id WHERE v.host_id=org AND v.name=fixture.venue;
    IF plan IS NULL THEN
      plan := (create_venue(org,jsonb_build_object('name',fixture.venue,'city',fixture.city,
        'countryCode','IN','timeZone','Asia/Kolkata','address','12 Park Avenue',
        'hall','{"name":"Hall 1","rows":[{"section":"Main","label":"A","count":8,"accessible":[1]},
          {"section":"Balcony","label":"B","count":8}]}'::jsonb))->>'mapId')::uuid;
    END IF;
    eid := (new_event(org,jsonb_build_object('title',fixture.title,'category',fixture.category,
      'metadata',jsonb_build_object('performers',jsonb_build_array(fixture.artist))))->>'id')::uuid;
    start_time := ((now() AT TIME ZONE 'Asia/Kolkata')::date+fixture.days+time '19:00') AT TIME ZONE 'Asia/Kolkata';
    PERFORM schedule_performance(eid,1,jsonb_build_object('mapId',plan,'startsAt',start_time,
      'endsAt',start_time+interval '2 hours','salesOpenAt',now()-interval '1 day','salesCloseAt',start_time,
      'currency','INR','tiers',jsonb_build_array(jsonb_build_object('section','Main','priceMinor',fixture.price),
      jsonb_build_object('section','Balcony','priceMinor',fixture.price+25000))));
    PERFORM publish_event(eid,2);
    INSERT INTO favorites(user_id,event_id)
      SELECT id,eid FROM users WHERE id IN ('00000000-0000-4000-8000-000000000001',
        '00000000-0000-4000-8000-000000000002',manager) ORDER BY id LIMIT fixture.stars;
  END LOOP;
END $$;
