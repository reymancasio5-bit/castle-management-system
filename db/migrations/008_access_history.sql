CREATE TABLE access_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  data jsonb NOT NULL,
  id text GENERATED ALWAYS AS (data->>'id') STORED UNIQUE NOT NULL
);

-- Older invitations have a creation time and status, but no actor or acceptance time.
INSERT INTO access_events (data)
SELECT jsonb_build_object(
  'id', gen_random_uuid(), 'createdAt', data->>'createdAt', 'actor', 'Unknown',
  'target', data->>'name', 'email', email, 'action', 'Invited',
  'detail', 'Earlier invitation · ' || status || ' at migration'
) FROM invitations ORDER BY seq;
