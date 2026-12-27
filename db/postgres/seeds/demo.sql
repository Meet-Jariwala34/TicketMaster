-- Local and test fixtures only. UUID suffixes keep examples readable in SQL.
INSERT INTO users (id,display_name,email) VALUES
('00000000-0000-4000-8000-000000000001','Sam','sam@example.test'),
('00000000-0000-4000-8000-000000000002','Jo','jo@example.test'),
('00000000-0000-4000-8000-000000000003','River Manager','manager@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO user_roles (user_id,role) SELECT id,'buyer' FROM users
  WHERE email IN ('sam@example.test','jo@example.test') ON CONFLICT DO NOTHING;
INSERT INTO hosts (id,name,kind,status) VALUES
('00000000-0000-4000-8000-000000000010','River Arts','organization','verified'),
('00000000-0000-4000-8000-000000000011','Central Arts','organization','verified')
ON CONFLICT (id) DO NOTHING;
INSERT INTO host_members (host_id,user_id,role) VALUES
('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000003','owner')
ON CONFLICT DO NOTHING;
INSERT INTO venues (id,name,street_address,city,country_code,time_zone,host_id) VALUES
('00000000-0000-4000-8000-000000000020','River Cinema','14 River Road','Pune','IN','Asia/Kolkata','00000000-0000-4000-8000-000000000010')
ON CONFLICT (id) DO UPDATE SET host_id=excluded.host_id WHERE venues.host_id IS NULL;
INSERT INTO halls (id,venue_id,name) VALUES
('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000020','Hall 2')
ON CONFLICT (id) DO NOTHING;
INSERT INTO seat_maps (id,hall_id,version) VALUES
('00000000-0000-4000-8000-000000000022','00000000-0000-4000-8000-000000000021',1),
('00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000021',2)
ON CONFLICT (id) DO NOTHING;
INSERT INTO seats (id,map_id,section,row_label,seat_label)
SELECT ('00000000-0000-4000-8000-' || lpad((100+n)::text,12,'0'))::uuid,
       '00000000-0000-4000-8000-000000000022', 'Main', 'A', n::text
FROM generate_series(12,21) n ON CONFLICT (id) DO NOTHING;
INSERT INTO seats (id,map_id,section,row_label,seat_label) VALUES
('00000000-0000-4000-8000-000000000212','00000000-0000-4000-8000-000000000023','Main','A','12')
ON CONFLICT (id) DO NOTHING;
INSERT INTO events (id,host_id,title,category,status) VALUES
('00000000-0000-4000-8000-000000000030','00000000-0000-4000-8000-000000000010','The Last Orbit','film','published'),
('00000000-0000-4000-8000-000000000031','00000000-0000-4000-8000-000000000010','River Preview','film','draft'),
('00000000-0000-4000-8000-000000000032','00000000-0000-4000-8000-000000000011','Central Preview','film','draft')
ON CONFLICT (id) DO NOTHING;
INSERT INTO performances (id,event_id,map_id,starts_at,ends_at,sales_open_at,sales_close_at,status,currency)
SELECT ('00000000-0000-4000-8000-0000000000' || n)::uuid,
       '00000000-0000-4000-8000-000000000030','00000000-0000-4000-8000-000000000022',
       start_time, start_time + interval '2 hours', now() - interval '1 day',start_time,'on_sale','INR'
FROM (SELECT n, (date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata') + interval '30 days'
  + (18 + 3*(n-40))*interval '1 hour') AT TIME ZONE 'Asia/Kolkata' AS start_time
  FROM generate_series(40,41) n) x
ON CONFLICT (id) DO NOTHING;
INSERT INTO price_tiers (performance_id,id,name,price_minor) VALUES
('00000000-0000-4000-8000-000000000040','00000000-0000-4000-8000-000000000050','Standard',25000),
('00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000051','Standard',30000)
ON CONFLICT DO NOTHING;
INSERT INTO performance_seats (performance_id,seat_id,map_id,tier_id)
SELECT p.id,s.id,p.map_id,t.id FROM performances p
JOIN seats s ON s.map_id=p.map_id JOIN price_tiers t ON t.performance_id=p.id
WHERE p.id IN ('00000000-0000-4000-8000-000000000040','00000000-0000-4000-8000-000000000041')
  AND t.name='Standard' AND s.section='Main' AND s.row_label='A' AND s.seat_label IN
  ('12','13','14','15','16','17','18','19','20','21')
ON CONFLICT DO NOTHING;
