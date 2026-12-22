-- JSON null means “No project”. Keep the key mandatory and let the existing
-- generated column and foreign key validate every supplied project ID.
ALTER TABLE tasks
  ALTER COLUMN project_id DROP NOT NULL,
  ADD CONSTRAINT tasks_explicit_project CHECK (
    data ? 'projectId' AND jsonb_typeof(data->'projectId') IN ('string', 'null')
  );
