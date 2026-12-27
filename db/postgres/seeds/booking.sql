-- Standalone local demo. Do not update or clear a previous visitor's inventory.
DO $$
DECLARE
  org uuid := '00000000-0000-4000-8000-000000000010';
  event uuid := '00000000-0000-4000-8000-000000000060';
  place uuid := '00000000-0000-4000-8000-000000000061';
  room uuid := '00000000-0000-4000-8000-000000000062';
  plan uuid := '00000000-0000-4000-8000-000000000063';
  showtime timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('local.booking.seed'));
  IF EXISTS (SELECT FROM events WHERE id=event) THEN RETURN; END IF;
  PERFORM set_config('ticketing.actor_id','00000000-0000-4000-8000-000000000003',true);
  INSERT INTO venues(id,host_id,name,street_address,city,country_code,time_zone)
    VALUES(place,org,'Indigo Hall','18 Riverside Road','Surat','IN','Asia/Kolkata');
  INSERT INTO halls(id,venue_id,name) VALUES(room,place,'Auditorium 1');
  INSERT INTO seat_maps(id,hall_id,version) VALUES(plan,room,1);
  INSERT INTO seats(id,map_id,section,row_label,seat_label,accessible)
    SELECT ('00000000-0000-4000-8000-0000000006'||lpad(n::text,2,'0'))::uuid,
      plan,CASE WHEN n<=40 THEN 'Floor' ELSE 'Balcony' END,
      chr(65+(n-1)/10),((n-1)%10+1)::text,n IN (1,10)
    FROM generate_series(1,60) n;
  INSERT INTO events(id,host_id,title,category,metadata)
    VALUES(event,org,'Echo Harbor','Concert','{"performers":["The Sundials","Mira Patel"]}');
  FOR n IN 1..2 LOOP
    showtime := ((now() AT TIME ZONE 'Asia/Kolkata')::date+60+time '18:00'
      +(n-1)*interval '3 hours') AT TIME ZONE 'Asia/Kolkata';
    PERFORM schedule_performance(event,n,jsonb_build_object('mapId',plan,'startsAt',showtime,
      'endsAt',showtime+interval '2 hours','salesOpenAt',now()-interval '1 day','salesCloseAt',showtime,
      'currency','INR','tiers','[{"section":"Floor","priceMinor":65000},{"section":"Balcony","priceMinor":40000}]'::jsonb));
  END LOOP;
  PERFORM publish_event(event,3);
END $$;
