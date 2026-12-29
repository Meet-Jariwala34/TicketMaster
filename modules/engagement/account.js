export async function profile(db) {
  const {rows}=await db.query(`
    SELECT u.display_name AS name,u.email,coalesce(u.phone_e164,'') AS phone,
      coalesce(p.bio,'') AS bio,coalesce(p.birth_date::text,'') AS birthday,coalesce(p.city,'') AS city,
      coalesce(p.interests,'{}') AS interests,coalesce(p.genres,'{}') AS genres,
      coalesce(p.languages,'{}') AS languages,coalesce(p.personalized,false) AS personalized,
      coalesce(p.remember,false) AS remember,coalesce(p.offers,false) AS offers,
      coalesce(p.reminders,false) AS reminders,p.photo IS NOT NULL AS "hasPhoto",coalesce(p.revision,0) AS revision
    FROM users u LEFT JOIN user_profiles p ON p.user_id=u.id WHERE u.id=actor_id() AND u.status='active'`);
  return rows[0];
}

export const change=(db,op,data=null,photo=null)=>
  db.query('SELECT customer_change($1,$2,$3)',[op,data,photo]);

// Rank upcoming public performances, then keep the strongest match per event.
// Never place buyer signals in the public search index or shared cache.
export async function feed(db) {
  const {rows:[settings]}=await db.query(`
    SELECT personalized,remember FROM user_profiles WHERE user_id=actor_id()`);
  const recent=settings?.remember ? (await db.query(`
    SELECT e.id,e.title,e.category,e.poster_asset_id AS "posterAssetId" FROM user_profiles p
    CROSS JOIN LATERAL unnest(p.recent) WITH ORDINALITY r(id,pos)
    JOIN events e ON e.id=r.id
    WHERE p.user_id=actor_id() AND p.remember
      AND EXISTS (SELECT FROM public_performances s WHERE s.event_id=e.id)
    ORDER BY r.pos`)).rows : [];
  if (!settings?.personalized) return {recent,items:[]};
  const {rows:items}=await db.query(`
    WITH candidates AS MATERIALIZED (
      SELECT id,event_id FROM public_performances
      WHERE status='on_sale' AND starts_at>now() AND sales_close_at>now()
      ORDER BY starts_at,id LIMIT 250
    ), history AS (
      SELECT e.category FROM orders o JOIN public_performances p ON p.id=o.performance_id
      JOIN events e ON e.id=p.event_id WHERE o.buyer_id=actor_id() AND o.status='confirmed'
      ORDER BY o.created_at DESC LIMIT 20
    ), scored AS (
      SELECT d.event_id AS id,d.title,d.category,d.poster_asset_id AS "posterAssetId",d.city,d.venue,d.starts_at AS "startsAt",
        d.performance_id AS "performanceId", d.time_zone AS "timeZone",d.currency,
        d.prices[1]::float8 AS "priceMinor",
        (CASE WHEN lower(d.category)=ANY(p.interests) THEN 30 ELSE 0 END
        +CASE WHEN lower(d.city)=lower(p.city) OR starts_with(lower(d.city),lower(p.city)||' (') THEN 20 ELSE 0 END
        +CASE WHEN lower(e.metadata->>'genre')=ANY(p.genres) THEN 15 ELSE 0 END
        +CASE WHEN lower(e.metadata->>'language')=ANY(p.languages) THEN 10 ELSE 0 END
        +CASE WHEN d.category IN (SELECT category FROM history) THEN 10 ELSE 0 END
        +CASE WHEN EXISTS (SELECT FROM events v WHERE v.id=ANY(p.recent) AND v.category=d.category) THEN 5 ELSE 0 END
        +least(10,d.trend)) AS score
      FROM discovery_rows(ARRAY(SELECT event_id FROM candidates)) d
      JOIN candidates c ON c.id=d.performance_id JOIN events e ON e.id=d.event_id
      JOIN user_profiles p ON p.user_id=actor_id() AND p.personalized
    ), best AS (
      SELECT DISTINCT ON (id) * FROM scored ORDER BY id,score DESC,"startsAt","performanceId"
    )
    SELECT * FROM best ORDER BY score DESC,"startsAt",id LIMIT 6`);
  return {recent,items:items.map(({score,...event})=>event)};
}
