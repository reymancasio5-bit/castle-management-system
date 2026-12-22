-- Listing documents use the CRM's access rules, independent of board files.
-- Normal detail reads select only metadata. Bytes are read on explicit download.
CREATE TABLE onboarding_files (
  seq bigint GENERATED ALWAYS AS IDENTITY,
  listing_id text NOT NULL REFERENCES onboarding_listings(id),
  data jsonb NOT NULL,
  id text GENERATED ALWAYS AS (data->>'id') STORED PRIMARY KEY,
  uploaded_by text GENERATED ALWAYS AS (data->>'actorId') STORED NOT NULL REFERENCES employees(id),
  contents bytea NOT NULL,
  CHECK (octet_length(contents) BETWEEN 1 AND 4194304),
  CHECK ((data->>'size')::integer = octet_length(contents))
);
CREATE INDEX onboarding_file_list ON onboarding_files (listing_id, seq DESC);
