-- Local development only. Run as the development owner after each request.
SELECT u.id,u.email,u.status,r.role,c.password_hash LIKE '$argon2id$%' AS argon2id
FROM ticketing.users u JOIN ticketing.user_roles r ON r.user_id=u.id
JOIN ticketing.credentials c ON c.user_id=u.id WHERE u.email='buyer3@example.test';

SELECT s.id,s.access_until,s.expires_at,s.revoked_at,count(*) AS refresh_versions,
       count(*) FILTER (WHERE r.consumed_at IS NOT NULL) AS rotated
FROM ticketing.sessions s JOIN ticketing.refresh_tokens r ON r.session_id=s.id
JOIN ticketing.users u ON u.id=s.user_id WHERE u.email='buyer3@example.test'
GROUP BY s.id ORDER BY s.created_at DESC;

SELECT p.created_at,p.expires_at,p.consumed_at FROM ticketing.password_resets p
JOIN ticketing.users u ON u.id=p.user_id WHERE u.email='buyer3@example.test';
