-- Keep the company library independent of workspace snapshots. Only the
-- published PDF is retained, including when the source was a Word document.
CREATE TABLE sop_documents (
  id uuid PRIMARY KEY,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 180),
  filename text NOT NULL CHECK (char_length(filename) BETWEEN 1 AND 255),
  source text NOT NULL CHECK (source IN ('pdf', 'docx')),
  uploaded_by text NOT NULL REFERENCES employees(id),
  uploader_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  contents bytea NOT NULL CHECK (octet_length(contents) BETWEEN 1 AND 20971520),
  size integer GENERATED ALWAYS AS (octet_length(contents)) STORED
);
CREATE INDEX sop_library_order ON sop_documents (created_at DESC, id DESC);
