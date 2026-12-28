-- Aggregate ticket inventory independently of payment retries and ledger effects.
-- Never join all three fact tables together, which would multiply seat counts.
CREATE INDEX ledger_attempt_effects ON ledger_entries(attempt_id) WHERE attempt_id IS NOT NULL;

CREATE FUNCTION host_event_report(org uuid, eid uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE financial boolean; result jsonb;
BEGIN
  PERFORM require_host(org,'read');
  IF NOT EXISTS (SELECT FROM events WHERE id=eid AND host_id=org) THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='TM404';
  END IF;
  SELECT role IN ('owner','finance') INTO financial FROM host_members
    WHERE host_id=org AND user_id=actor_id();

  WITH shows AS MATERIALIZED (
    SELECT id,starts_at,currency FROM performances WHERE event_id=eid AND status<>'cancelled'
  ), inventory AS (
    SELECT s.performance_id,count(*) capacity,count(s.order_id) sold,
      count(*) FILTER (WHERE h.status='active' AND h.expires_at>statement_timestamp()) held
    FROM shows p JOIN performance_seats s ON s.performance_id=p.id LEFT JOIN holds h ON h.id=s.hold_id
    GROUP BY s.performance_id
  ), payments AS (
    SELECT o.performance_id,
      sum(l.amount_minor) FILTER (WHERE l.kind='sale') sales,
      sum(l.amount_minor) FILTER (WHERE l.kind='refund') refunds,
      sum(l.amount_minor) FILTER (WHERE l.kind='chargeback') chargebacks,
      sum(l.amount_minor) net
    FROM shows p JOIN orders o ON o.performance_id=p.id
    JOIN payment_attempts a ON a.order_id=o.id JOIN ledger_entries l ON l.attempt_id=a.id
    WHERE financial AND l.host_id=org AND l.currency=p.currency AND l.kind IN ('sale','refund','chargeback')
    GROUP BY o.performance_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'capacity',i.capacity,
    'sold',i.sold,'held',i.held,'available',i.capacity-i.sold-i.held,
    'occupancyPct',round(100.0*i.sold/nullif(i.capacity,0),1))
    || CASE WHEN financial THEN jsonb_build_object('currency',p.currency,
      'sales',coalesce(m.sales,0)::text,'refunds',coalesce(m.refunds,0)::text,
      'chargebacks',coalesce(m.chargebacks,0)::text,'net',coalesce(m.net,0)::text)
      ELSE '{}'::jsonb END ORDER BY p.starts_at,p.id),'[]'::jsonb)
    INTO result FROM shows p JOIN inventory i ON i.performance_id=p.id
    LEFT JOIN payments m ON m.performance_id=p.id;
  RETURN jsonb_build_object('eventId',eid,'performances',result);
END $$;

-- The cursor is resolved inside this show. Do not reveal buyer or payment IDs.
CREATE FUNCTION host_bookings(org uuid, pid uuid, after_id uuid, cap int)
RETURNS TABLE(id uuid,"createdAt" timestamptz,status text,quantity bigint,"totalMinor" text,currency text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  PERFORM require_host(org,'read');
  IF NOT EXISTS (SELECT FROM host_members m WHERE m.host_id=org AND m.user_id=actor_id()
      AND m.role IN ('owner','finance')) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='TM403';
  END IF;
  IF NOT EXISTS (SELECT FROM performances p JOIN events e ON e.id=p.event_id
                 WHERE p.id=pid AND e.host_id=org) THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='TM404';
  END IF;
  RETURN QUERY SELECT o.id,o.created_at,o.status,
    (SELECT count(*) FROM order_items i WHERE i.order_id=o.id),o.total_minor::text,o.currency
    FROM orders o WHERE o.performance_id=pid AND o.status IN ('confirmed','refunded')
      AND (after_id IS NULL OR (o.created_at,o.id)<(
        SELECT c.created_at,c.id FROM orders c WHERE c.id=after_id AND c.performance_id=pid
          AND c.status IN ('confirmed','refunded')))
    ORDER BY o.created_at DESC,o.id DESC LIMIT least(cap,51);
END $$;
REVOKE EXECUTE ON FUNCTION host_bookings(uuid,uuid,uuid,int),host_event_report(uuid,uuid) FROM PUBLIC;
