-- JSON snapshots use "deleted" for historical attribution, never an employee
-- record. Keep validating every real ID and reject missing attribution keys.
ALTER TABLE employees ADD CONSTRAINT employees_reserved_id CHECK (id <> 'deleted');

ALTER TABLE projects DROP COLUMN owner_id,
  ADD COLUMN owner_id text GENERATED ALWAYS AS (NULLIF(data->>'ownerId', 'deleted')) STORED REFERENCES employees(id),
  ADD CHECK (data->>'ownerId' IS NOT NULL);

ALTER TABLE tasks DROP COLUMN assignee_id,
  ADD COLUMN assignee_id text GENERATED ALWAYS AS (NULLIF(data->>'assigneeId', 'deleted')) STORED REFERENCES employees(id),
  ADD CHECK (data->>'assigneeId' IS NOT NULL);
CREATE INDEX tasks_assignee ON tasks(assignee_id);

ALTER TABLE mistakes DROP COLUMN member_id,
  ADD COLUMN member_id text GENERATED ALWAYS AS (NULLIF(data->>'memberId', 'deleted')) STORED REFERENCES employees(id),
  ADD CHECK (data->>'memberId' IS NOT NULL);

ALTER TABLE threads DROP COLUMN author_id,
  ADD COLUMN author_id text GENERATED ALWAYS AS (NULLIF(data->>'authorId', 'deleted')) STORED REFERENCES employees(id),
  ADD CHECK (data->>'authorId' IS NOT NULL);

ALTER TABLE activity DROP COLUMN actor_id,
  ADD COLUMN actor_id text GENERATED ALWAYS AS (NULLIF(data->>'actorId', 'deleted')) STORED REFERENCES employees(id),
  ADD CHECK (data->>'actorId' IS NOT NULL);

ALTER TABLE onboarding_events DROP COLUMN actor_id,
  ADD COLUMN actor_id text GENERATED ALWAYS AS (NULLIF(data->>'actorId', 'deleted')) STORED REFERENCES employees(id),
  ADD CHECK (data->>'actorId' IS NOT NULL);

ALTER TABLE onboarding_files DROP COLUMN uploaded_by,
  ADD COLUMN uploaded_by text GENERATED ALWAYS AS (NULLIF(data->>'actorId', 'deleted')) STORED REFERENCES employees(id),
  ADD CHECK (data->>'actorId' IS NOT NULL);

-- Shared files and messages can outlive the account. Detach them before
-- removing the chat membership so replies and attachments stay intact.
ALTER TABLE board_files ALTER COLUMN uploaded_by DROP NOT NULL;
ALTER TABLE sop_documents ALTER COLUMN uploaded_by DROP NOT NULL;
ALTER TABLE chat_messages ALTER COLUMN sender_id DROP NOT NULL;
