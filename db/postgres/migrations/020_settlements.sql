-- The rate is part of the order quote, never supplied by the client. Existing
-- orders retain a zero rate. Change the default for future orders only.
ALTER TABLE orders ADD COLUMN commission_bps smallint NOT NULL DEFAULT 0
  CHECK (commission_bps BETWEEN 0 AND 10000);
ALTER TABLE orders ALTER COLUMN commission_bps SET DEFAULT 500;
CREATE TRIGGER fixed_rate BEFORE UPDATE OF commission_bps ON orders
  FOR EACH ROW WHEN (NEW.commission_bps IS DISTINCT FROM OLD.commission_bps)
  EXECUTE FUNCTION reject_mutation();

-- Immutable allocation journal alongside the processor cash ledger. A zero
-- buyer payment (100% coupon) still has a host payable and a platform expense.
CREATE TABLE order_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders,
  sale_id uuid UNIQUE REFERENCES ledger_entries,
  host_id uuid NOT NULL REFERENCES hosts,
  performance_id uuid NOT NULL REFERENCES performances,
  currency text NOT NULL,
  created_at timestamptz NOT NULL,
  reversal boolean NOT NULL DEFAULT false,
  seats integer NOT NULL CHECK (seats>0),
  rate_bps smallint NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
  face_minor bigint NOT NULL,
  coupon_minor bigint NOT NULL,
  commission_minor bigint NOT NULL,
  host_minor bigint GENERATED ALWAYS AS (face_minor-commission_minor) STORED,
  platform_minor bigint GENERATED ALWAYS AS (commission_minor-coupon_minor) STORED,
  UNIQUE(order_id,reversal),
  CHECK (CASE WHEN reversal THEN face_minor<=0 AND sale_id IS NULL
         ELSE face_minor>=0 END),
  CHECK (commission_minor BETWEEN least(0,face_minor) AND greatest(0,face_minor)),
  CHECK (coupon_minor BETWEEN least(0,face_minor) AND greatest(0,face_minor))
);
ALTER TABLE order_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_settlements FORCE ROW LEVEL SECURITY;
CREATE POLICY maintenance ON order_settlements TO CURRENT_USER USING (true) WITH CHECK (true);
CREATE TRIGGER fixed_settlement BEFORE UPDATE OR DELETE ON order_settlements
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE INDEX settlement_period ON order_settlements(currency,created_at DESC,id DESC);
CREATE INDEX settlement_host ON order_settlements(host_id,currency,created_at DESC,id DESC);
CREATE INDEX settlement_show ON order_settlements(performance_id);

-- Compute each seat independently in minor units before summing. Seat discounts
-- reduce face value. Platform coupons, taxes and service fees do not reduce it.
CREATE VIEW settlement_quotes AS
  SELECT o.id order_id,l.id sale_id,e.host_id,o.performance_id,o.currency,
    coalesce(l.created_at,(SELECT min(t.issued_at) FROM tickets t WHERE t.order_id=o.id),
      transaction_timestamp()) created_at,
    lines.seats,o.commission_bps rate_bps,lines.face_minor,
    o.coupon_discount_minor coupon_minor,lines.commission_minor
  FROM orders o JOIN performances p ON p.id=o.performance_id JOIN events e ON e.id=p.event_id
  LEFT JOIN payment_attempts a ON a.order_id=o.id AND a.status='captured'
  LEFT JOIN ledger_entries l ON l.attempt_id=a.id AND l.kind='sale'
  CROSS JOIN LATERAL (
    SELECT count(*)::int seats,sum(price_minor-discount_minor)::bigint face_minor,
      sum(round((price_minor-discount_minor)::numeric*o.commission_bps/10000))::bigint commission_minor
    FROM hold_items i WHERE i.hold_id=o.hold_id
  ) lines WHERE o.status='confirmed';

CREATE FUNCTION record_settlement() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  IF NEW.status='confirmed' THEN
    INSERT INTO order_settlements(order_id,sale_id,host_id,performance_id,currency,created_at,
      seats,rate_bps,face_minor,coupon_minor,commission_minor)
    SELECT * FROM settlement_quotes WHERE order_id=NEW.id;
  ELSE
    -- Reverse only the allocation. The processor records its own cash refund.
    INSERT INTO order_settlements(order_id,host_id,performance_id,currency,created_at,
      seats,rate_bps,face_minor,coupon_minor,commission_minor,reversal)
    SELECT order_id,host_id,performance_id,currency,transaction_timestamp(),
      seats,rate_bps,-face_minor,-coupon_minor,-commission_minor,true
    FROM order_settlements WHERE order_id=NEW.id AND NOT reversal;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing settlement' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER post_settlement AFTER UPDATE OF status ON orders
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('confirmed','refunded'))
  EXECUTE FUNCTION record_settlement();

-- Credit historical coupons without changing buyer receipts or charging old orders.
INSERT INTO order_settlements(order_id,sale_id,host_id,performance_id,currency,created_at,
  seats,rate_bps,face_minor,coupon_minor,commission_minor)
SELECT * FROM settlement_quotes;

-- Present a captured sale and its allocation once. Late captures and their
-- refunds stay in cash activity but never create commission or a host payable.
CREATE VIEW financial_activity AS
  SELECT s.id,s.created_at,s.host_id,s.currency,s.order_id,s.performance_id,
    CASE WHEN s.reversal THEN 'reversal' ELSE 'sale' END kind,
    coalesce(l.amount_minor,0) amount_minor,s.seats,s.rate_bps,s.face_minor,
    s.coupon_minor,s.commission_minor,s.host_minor,s.platform_minor
  FROM order_settlements s LEFT JOIN ledger_entries l ON l.id=s.sale_id
  UNION ALL
  SELECT l.id,l.created_at,l.host_id,l.currency,a.order_id,o.performance_id,
    l.kind,l.amount_minor,0,NULL::smallint,0,0,0,0,
    CASE WHEN l.kind IN ('fee','cost','adjustment') THEN l.amount_minor ELSE 0 END
  FROM ledger_entries l LEFT JOIN payment_attempts a ON a.id=l.attempt_id
  LEFT JOIN orders o ON o.id=a.order_id
  WHERE NOT EXISTS (SELECT FROM order_settlements s WHERE s.sale_id=l.id);

-- Called only through the existing elevated staff reports gate, or scoped
-- host_sales for owners and finance members. All totals use exact integers.
CREATE OR REPLACE FUNCTION sales_days(org uuid, data jsonb, internal boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE first_day date := (data->>'from')::date; last_day date := (data->>'to')::date;
  start_at timestamptz:=first_day::timestamp AT TIME ZONE 'UTC';
  end_at timestamptz:=(last_day+1)::timestamp AT TIME ZONE 'UTC';
  result jsonb; after_id uuid:=(data->>'cursor')::uuid; after_time timestamptz;
BEGIN
  IF first_day IS NULL OR last_day IS NULL OR last_day-first_day NOT BETWEEN 0 AND 365 THEN
    RAISE EXCEPTION 'INVALID_PERIOD' USING ERRCODE='TM400';
  END IF;
  IF internal AND data ? 'transactions' THEN
    IF after_id IS NOT NULL THEN
      SELECT created_at INTO after_time FROM financial_activity
        WHERE id=after_id AND currency=data->>'currency' AND (org IS NULL OR host_id=org)
        AND created_at>=start_at AND created_at<end_at;
      IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_CURSOR' USING ERRCODE='TM400'; END IF;
    END IF;
    WITH recent AS MATERIALIZED (
      SELECT * FROM financial_activity WHERE currency=data->>'currency' AND (org IS NULL OR host_id=org)
        AND created_at>=start_at AND created_at<end_at
        AND (after_id IS NULL OR (created_at,id)<(after_time,after_id))
      ORDER BY created_at DESC,id DESC LIMIT least(50,greatest(1,(data->>'limit')::int))+1
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',r.id,'createdAt',r.created_at,'kind',r.kind,'orderId',r.order_id,
      'hostId',r.host_id,'host',h.name,'event',e.title,'couponCode',o.coupon_code,
      'seats',r.seats,'rateBps',r.rate_bps,'amount',r.amount_minor::text,
      'face',r.face_minor::text,'coupons',r.coupon_minor::text,
      'commission',r.commission_minor::text,'hostNet',r.host_minor::text,'profit',r.platform_minor::text
    ) ORDER BY r.created_at DESC,r.id DESC),'[]') INTO result
    FROM recent r JOIN hosts h ON h.id=r.host_id LEFT JOIN orders o ON o.id=r.order_id
    LEFT JOIN performances p ON p.id=r.performance_id LEFT JOIN events e ON e.id=p.event_id;
    RETURN result;
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'day',day,'sales',sales::text,'refunds',refunds::text,'chargebacks',chargebacks::text,
    'net',(sales+refunds+chargebacks)::text,'payouts',payouts::text,
    'face',face::text,'commission',commission::text,'coupons',coupons::text,'hostNet',host_net::text
  ) || CASE WHEN internal THEN jsonb_build_object(
    'fees',fees::text,'costs',costs::text,'adjustments',adjustments::text,
    'earnings',(commission+fees)::text,'profit',profit::text,'tax',tax::text,'transactions',transactions::text
  ) ELSE '{}'::jsonb END ORDER BY day),'[]') INTO result
  FROM (
    SELECT (created_at AT TIME ZONE 'UTC')::date AS day,
      count(*) transactions,sum(face_minor) face,sum(coupon_minor) coupons,
      sum(commission_minor) commission,sum(host_minor) host_net,sum(platform_minor) profit,
      sum(CASE WHEN kind='sale' THEN amount_minor ELSE 0 END) sales,
      sum(CASE WHEN kind='refund' THEN amount_minor ELSE 0 END) refunds,
      sum(CASE WHEN kind='chargeback' THEN amount_minor ELSE 0 END) chargebacks,
      sum(CASE WHEN kind='payout' THEN amount_minor ELSE 0 END) payouts,
      sum(CASE WHEN kind='fee' THEN amount_minor ELSE 0 END) fees,
      sum(CASE WHEN kind='cost' THEN amount_minor ELSE 0 END) costs,
      sum(CASE WHEN kind='adjustment' THEN amount_minor ELSE 0 END) adjustments,
      sum(CASE WHEN kind='tax' THEN amount_minor ELSE 0 END) tax
    FROM financial_activity WHERE currency=data->>'currency' AND (org IS NULL OR host_id=org)
      AND (internal OR kind IN ('sale','refund','chargeback','payout','reversal'))
      AND created_at>=start_at AND created_at<end_at
    GROUP BY 1
  ) daily;
  RETURN result;
END $$;
REVOKE EXECUTE ON FUNCTION record_settlement(),sales_days(uuid,jsonb,boolean) FROM PUBLIC;

CREATE OR REPLACE FUNCTION host_event_report(org uuid, eid uuid) RETURNS jsonb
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
    SELECT l.performance_id,
      sum(l.amount_minor) FILTER (WHERE l.kind='sale') sales,
      sum(l.amount_minor) FILTER (WHERE l.kind='refund') refunds,
      sum(l.amount_minor) FILTER (WHERE l.kind='chargeback') chargebacks,
      sum(l.amount_minor) net,sum(l.face_minor) face,sum(l.commission_minor) commission,
      sum(l.coupon_minor) coupons,sum(l.host_minor) host_net
    FROM shows p JOIN financial_activity l ON l.performance_id=p.id
    WHERE financial AND l.host_id=org AND l.currency=p.currency
      AND l.kind IN ('sale','refund','chargeback','reversal')
    GROUP BY l.performance_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'capacity',i.capacity,
    'sold',i.sold,'held',i.held,'available',i.capacity-i.sold-i.held,
    'occupancyPct',round(100.0*i.sold/nullif(i.capacity,0),1))
    || CASE WHEN financial THEN jsonb_build_object('currency',p.currency,
      'face',coalesce(m.face,0)::text,'coupons',coalesce(m.coupons,0)::text,
      'commission',coalesce(m.commission,0)::text,'hostNet',coalesce(m.host_net,0)::text,
      'sales',coalesce(m.sales,0)::text,'refunds',coalesce(m.refunds,0)::text,
      'chargebacks',coalesce(m.chargebacks,0)::text,'net',coalesce(m.net,0)::text)
      ELSE '{}'::jsonb END ORDER BY p.starts_at,p.id),'[]'::jsonb)
    INTO result FROM shows p JOIN inventory i ON i.performance_id=p.id
    LEFT JOIN payments m ON m.performance_id=p.id;
  RETURN jsonb_build_object('eventId',eid,'performances',result);
END $$;

-- Reuse the existing tenant, finance role and cursor checks before joining
-- order-level amounts. No new read grants on the journal or the views.
CREATE FUNCTION host_booking_amounts(org uuid, pid uuid, after_id uuid, cap int)
RETURNS TABLE(id uuid,"createdAt" timestamptz,status text,quantity bigint,"totalMinor" text,currency text,
  "face" text,"coupons" text,"commission" text,"hostNet" text,"rateBps" smallint)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  SELECT b.*,s.face_minor::text,s.coupon_minor::text,s.commission_minor::text,
    CASE WHEN b.status='refunded' THEN '0' ELSE s.host_minor::text END,s.rate_bps
  FROM host_bookings(org,pid,after_id,cap) b
  LEFT JOIN order_settlements s ON s.order_id=b.id AND NOT s.reversal
  ORDER BY b."createdAt" DESC,b.id DESC
$$;
REVOKE EXECUTE ON FUNCTION host_booking_amounts(uuid,uuid,uuid,int) FROM PUBLIC;
