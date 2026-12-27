-- Select the environment's keyspace before applying. Each producer reuses
-- the original activity ID, bucket, timestamp and shard when retrying.
CREATE TABLE IF NOT EXISTS activity_by_event_hour (
  event_id uuid,
  hour_utc timestamp,
  shard smallint,
  occurred_at timestamp,
  activity_id uuid,
  activity_kind text,
  performance_id uuid,
  PRIMARY KEY ((event_id, hour_utc, shard), occurred_at, activity_id)
) WITH CLUSTERING ORDER BY (occurred_at DESC, activity_id ASC)
  AND default_time_to_live = 2592000
  AND compaction = {'class': 'TimeWindowCompactionStrategy',
                    'compaction_window_unit':'DAYS','compaction_window_size':'1'};
