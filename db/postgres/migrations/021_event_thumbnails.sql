-- Keep binary data out of search results and event metadata.
CREATE TABLE event_thumbnails (
  event_id uuid PRIMARY KEY REFERENCES events ON DELETE CASCADE,
  image bytea NOT NULL CHECK (octet_length(image) BETWEEN 1 AND 2097152)
);
ALTER TABLE event_thumbnails ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_thumbnails FORCE ROW LEVEL SECURITY;
CREATE POLICY maintenance ON event_thumbnails TO CURRENT_USER USING (true) WITH CHECK (true);
-- Inherit publication, verification and membership rules from events.
CREATE POLICY visible_event ON event_thumbnails FOR SELECT USING (
  EXISTS (SELECT FROM events WHERE id=event_id)
);

CREATE FUNCTION save_thumbnail(eid uuid, version bigint, content bytea) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  PERFORM lock_draft(eid,version,'edit');
  IF content IS NULL THEN
    DELETE FROM event_thumbnails WHERE event_id=eid;
  ELSE
    INSERT INTO event_thumbnails VALUES(eid,content)
      ON CONFLICT(event_id) DO UPDATE SET image=excluded.image;
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION save_thumbnail(uuid,bigint,bytea) FROM PUBLIC;
