#!/bin/sh
set -eu
umask 077
export PGHOST=postgres PGUSER=stage_owner PGDATABASE=ticketing_stage PGCONNECT_TIMEOUT=5
: "${PGPASSWORD:?Use the isolated staging service}"
directory=/backups
snapshot() {
  file="$directory/phase10-$(date -u +%Y%m%dT%H%M%SZ)-$(hostname)-$$.dump"
  pg_dump --format=custom --file="$file.partial"
  pg_restore --list "$file.partial" >/dev/null
  mv "$file.partial" "$file"
  echo "Saved $file"
  # Rotate only complete staging archives after publishing a new one.
  find "$directory" -type f -name 'phase10-*.dump' -mtime +7 -delete
}
verify() {
  archive=$(find "$directory" -type f -name 'phase10-*.dump' | sort | tail -1)
  [ -n "$archive" ] || { echo 'No staging backup found' >&2; exit 1; }
  testdb="restore_check_$(date +%s)_$$"
  createdb "$testdb"
  trap 'dropdb "$testdb"' EXIT
  pg_restore --exit-on-error --single-transaction --dbname="$testdb" "$archive"
  psql -X -v ON_ERROR_STOP=1 -d "$testdb" <<'SQL'
DO $$
BEGIN
  IF current_database() NOT LIKE 'restore_check_%'
     OR NOT EXISTS(SELECT FROM ticketing.schema_migrations WHERE name='017_checkout_and_discovery.sql')
     OR NOT EXISTS(SELECT FROM ticketing.events WHERE id='00000000-0000-4000-8000-000000000060')
     OR EXISTS(SELECT FROM ticketing.tickets WHERE status IN ('valid','used')
               GROUP BY performance_id,seat_id HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Staging restore verification failed';
  END IF;
END $$;
SELECT count(*) AS restored_tickets FROM ticketing.tickets;
SQL
  echo "Verified restore of $archive"
}
case "${1:-schedule}" in
  now) snapshot ;;
  verify) verify ;;
  schedule) while :; do snapshot; sleep 86400; done ;;
  *) exit 2 ;;
esac
