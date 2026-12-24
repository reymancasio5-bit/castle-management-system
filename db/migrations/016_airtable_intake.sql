-- One inbound n8n credential per workspace. Store only a digest of the random key.
CREATE TABLE airtable_intake (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  key_hash bytea NOT NULL CHECK (octet_length(key_hash) = 32),
  assignee_id text REFERENCES employees(id) ON DELETE SET NULL,
  last_received_at timestamptz
);

-- Keep the delivery receipt after disconnect or listing deletion so replaying an
-- Airtable event cannot recreate a property. No copy of the payload is retained.
CREATE TABLE airtable_intake_receipts (
  base_id text NOT NULL,
  table_id text NOT NULL,
  record_id text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (base_id, table_id, record_id)
);
