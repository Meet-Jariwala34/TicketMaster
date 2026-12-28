// The same predicate selects a price, city and local date within one performance.
// On an index hit, recheck those public IDs in one round trip. A hidden host,
// closed sale, or disabled show disappears even while an old PIT is open.
export async function listings(pool, q, ids = null, after = null) {
  if (ids && !ids.length) return [];
  const {rows} = await pool.query(`
    WITH matching AS (
      SELECT d.*, price.amount,
        CASE WHEN $10='trending' THEN -trend ELSE 0 END AS ranking
      FROM ticketing.discovery_rows($1::uuid[]) d
      CROSS JOIN LATERAL (
        SELECT min(p) AS amount FROM unnest(prices) p
        WHERE p BETWEEN coalesce($2::bigint,0) AND coalesce($3::bigint,9223372036854775807)
      ) price
      WHERE price.amount IS NOT NULL
        AND ($4::text IS NULL OR currency=$4) AND ($5::text IS NULL OR lower(city)=$5 OR starts_with(lower(city),$5||' ('))
        AND ($6::date IS NULL OR local_day=$6) AND ($7::text IS NULL OR lower(category)=$7)
        AND ($8::uuid IS NULL OR host_id=$8)
        AND NOT EXISTS (SELECT FROM unnest($9::text[]) word
          WHERE lower(concat_ws(' ', title,host_name,array_to_string(performers,' '))) !~ ('(^|[^[:alnum:]])'||word))
        AND NOT EXISTS (SELECT FROM unnest($11::text[]) word
          WHERE lower(host_name) !~ ('(^|[^[:alnum:]])'||word))
    ), grouped AS (
      SELECT DISTINCT ON (event_id) * FROM matching ORDER BY event_id,starts_at,performance_id
    )
    SELECT event_id AS id,title,category,host_id AS "hostId",host_name AS "hostName",
      performers,poster_asset_id AS "posterAssetId",performance_id AS "performanceId",
      city,venue,starts_at AS "startsAt",time_zone AS "timeZone",local_day::text AS date,
      currency,amount::float8 AS "priceMinor",ranking,starts_at::text AS instant
    FROM grouped WHERE $12::int IS NULL OR (ranking,starts_at,event_id)>($12,$13::timestamptz,$14::uuid)
    ORDER BY array_position($1,event_id),ranking,starts_at,event_id LIMIT $15`,
    [ids,q.minPriceMinor,q.maxPriceMinor,q.currency,q.city,q.date,q.category,q.hostId,q.q,q.sort,q.host,
      after?.[0],after?.[1],after?.[2],q.limit+1]);
  return rows;
}

export async function project(pool, batch) {
  const docs = new Map();
  for (const row of batch) {
    const prior = docs.get(row.event_id);
    if (!prior || prior.revision < Number(row.revision)) {
      docs.set(row.event_id,{revision:Number(row.revision),doc:{id:row.event_id,visible:false}});
    }
  }
  const {rows} = await pool.query(`
    SELECT d.*,local_day::text AS day FROM ticketing.discovery_rows($1) d`, [[...docs.keys()]]);
  for (const row of rows) {
    const {doc} = docs.get(row.event_id);
    if (!doc.visible) Object.assign(doc,{
      visible:true,host:row.host_name,hostId:row.host_id,category:row.category.toLowerCase(),
      names:[row.title,row.host_name,...row.performers],trend:row.trend,shows:[]
    });
    doc.shows.push({city:row.city.toLowerCase(),currency:row.currency,prices:row.prices.map(Number),
      day:row.day,start:row.starts_at,close:row.sales_close_at});
  }
  return [...docs.values()];
}

// Cards have a short TTL. Never let that grace period reveal a withdrawn show.
// Recheck all (event, performance) pairs in a single, reusable prepared query.
export async function checkPublication(pool, items = []) {
  if (!items.length) {
    const {rows:[{lag}]}=await pool.query('SELECT ticketing.publication_pending() AS lag');
    return {lag,visible:true};
  }
  const {rows:[result]} = await pool.query({
    name:'discovery-publication-v2',
    text:`SELECT ticketing.publication_pending() AS lag, count(*)::int AS visible
      FROM unnest($1::uuid[],$2::uuid[]) AS requested(event_id,id)
      JOIN ticketing.public_performances p USING(event_id,id)
      WHERE p.status='on_sale' AND p.starts_at>statement_timestamp()
        AND p.sales_close_at>statement_timestamp()`,
    values:[items.map(item=>item.id),items.map(item=>item.performanceId)]
  });
  return {lag:result.lag,visible:result.visible===items.length};
}
