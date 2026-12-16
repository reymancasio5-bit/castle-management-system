-- Raw files stay separate from the workspace JSON. A file can be referenced
-- by multiple cells when a row is duplicated.
CREATE TABLE board_files (
  id uuid PRIMARY KEY,
  filename text NOT NULL,
  contents bytea NOT NULL CHECK (octet_length(contents) <= 10485760),
  uploaded_by text NOT NULL REFERENCES employees(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
