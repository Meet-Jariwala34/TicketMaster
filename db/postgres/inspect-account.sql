-- Local demo only. Change the address below to your disposable buyer.
BEGIN READ ONLY;
SELECT u.display_name, u.status, p.city, p.languages, p.genres, p.interests,
       p.personalized, p.remember, cardinality(p.recent) AS recently_viewed,
       p.reminders, p.offers, p.revision, octet_length(p.photo) AS thumbnail_bytes,
       (SELECT count(*) FROM ticketing.favorites WHERE user_id=u.id) AS saved_events,
       (SELECT count(*) FROM ticketing.sessions WHERE user_id=u.id AND revoked_at IS NULL
         AND expires_at>now()) AS active_sessions
FROM ticketing.users u LEFT JOIN ticketing.user_profiles p ON p.user_id=u.id
WHERE lower(u.email)='profile.phase12@example.test';
COMMIT;
