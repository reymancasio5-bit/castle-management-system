-- Listings have their own read path. A workspace refresh never includes owner
-- contact information, onboarding notes, or a growing collection of listings.
CREATE TABLE onboarding_listings (
  data jsonb NOT NULL,
  id text GENERATED ALWAYS AS (data->>'id') STORED PRIMARY KEY,
  stage text GENERATED ALWAYS AS (data->>'stage') STORED NOT NULL
    CHECK (stage IN ('Intake','Collecting details','Listing setup','Review','Live')),
  assignee_id text GENERATED ALWAYS AS (NULLIF(data->>'assigneeId','')) STORED REFERENCES employees(id),
  archived boolean GENERATED ALWAYS AS ((data->>'archived')::boolean) STORED NOT NULL,
  updated_at text GENERATED ALWAYS AS (data->>'updatedAt') STORED NOT NULL,
  follow_up text GENERATED ALWAYS AS (NULLIF(data->>'followUp','')) STORED,
  target_date text GENERATED ALWAYS AS (NULLIF(data->>'targetDate','')) STORED
);
CREATE UNIQUE INDEX onboarding_address ON onboarding_listings
  (lower(regexp_replace(btrim(data->>'address'), '[[:space:]]+', ' ', 'g'))) WHERE NOT archived;
CREATE INDEX onboarding_latest ON onboarding_listings (archived, updated_at DESC, id);
CREATE INDEX onboarding_stage ON onboarding_listings (archived, stage, updated_at DESC, id);
CREATE INDEX onboarding_owner ON onboarding_listings (assignee_id, archived);
CREATE INDEX onboarding_follow_up ON onboarding_listings (follow_up) WHERE NOT archived AND stage <> 'Live';

CREATE TABLE onboarding_events (
  seq bigint GENERATED ALWAYS AS IDENTITY,
  listing_id text NOT NULL REFERENCES onboarding_listings(id),
  data jsonb NOT NULL,
  id text GENERATED ALWAYS AS (data->>'id') STORED PRIMARY KEY,
  actor_id text GENERATED ALWAYS AS (data->>'actorId') STORED NOT NULL REFERENCES employees(id)
);
CREATE INDEX onboarding_event_history ON onboarding_events (listing_id, seq DESC);
