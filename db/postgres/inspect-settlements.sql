-- Use the local owner login in ticketing_dev. Amounts are minor units (paise for INR).
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog, ticketing, pg_temp;
SET LOCAL TIME ZONE 'UTC';

-- 1. Expand a transaction in Admin > Finances and match its ID here.
SELECT a.created_at, a.id AS transaction_id, a.kind, a.host_id, a.order_id,
       a.currency, a.seats, a.rate_bps, o.coupon_code, a.amount_minor, a.face_minor,
       a.coupon_minor, a.commission_minor, a.host_minor, a.platform_minor
FROM financial_activity a LEFT JOIN orders o ON o.id=a.order_id
ORDER BY a.created_at DESC, a.id DESC LIMIT 50;

-- 2. Same UTC window as the admin panel on first load. Keep currencies separate.
SELECT currency, count(*) AS transactions,
       sum(CASE WHEN kind IN ('sale','refund','chargeback') THEN amount_minor ELSE 0 END) AS net_collections,
       sum(face_minor) AS ticket_value, sum(host_minor) AS host_earnings,
       sum(commission_minor) AS commission, sum(coupon_minor) AS platform_coupons,
       sum(commission_minor + CASE WHEN kind='fee' THEN amount_minor ELSE 0 END) AS platform_earnings,
       sum(platform_minor) AS recorded_profit
FROM financial_activity
WHERE created_at >= current_date - 29 AND created_at < current_date + 1
GROUP BY currency ORDER BY currency;

-- 3. Expect zero rows. A confirmed order needs exactly one balanced allocation.
SELECT o.id, o.currency, o.total_minor, s.face_minor, s.coupon_minor, s.host_minor, s.platform_minor
FROM orders o LEFT JOIN order_settlements s ON s.order_id=o.id AND NOT s.reversal
WHERE o.status='confirmed' AND (s.id IS NULL OR s.coupon_minor<>o.coupon_discount_minor
       OR s.host_minor+s.platform_minor<>s.face_minor-s.coupon_minor
       OR s.host_minor+s.commission_minor<>s.face_minor);

-- 4. Expect zero rows. A split must never add a second copy of payment cash.
SELECT currency FROM (
  SELECT currency,amount_minor AS amount FROM financial_activity
  UNION ALL
  SELECT currency,-amount_minor::numeric FROM ledger_entries
) cash GROUP BY currency HAVING sum(amount)<>0;
COMMIT;
