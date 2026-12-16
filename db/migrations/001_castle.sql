-- One organization per database. Lock this row before any workspace mutation,
-- including the initial administrator setup and invitation redemption.
CREATE TABLE workspace (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  organization text NOT NULL DEFAULT 'Castle',
  team_name text NOT NULL DEFAULT 'Team',
  boards jsonb
);
INSERT INTO workspace DEFAULT VALUES;

-- Each domain object keeps its typed, nested fields in JSONB. Generated keys
-- let Postgres enforce relationships and expose common fields directly in SQL.
CREATE TABLE employees (
  seq bigint GENERATED ALWAYS AS IDENTITY,
  data jsonb NOT NULL,
  id text GENERATED ALWAYS AS (data->>'id') STORED PRIMARY KEY,
  email text GENERATED ALWAYS AS (lower(data->>'email')) STORED NOT NULL UNIQUE,
  role text GENERATED ALWAYS AS (data->>'role') STORED NOT NULL
    CHECK (role IN ('Administrator', 'Manager', 'Employee'))
);

CREATE TABLE accounts (
  employee_id text PRIMARY KEY REFERENCES employees(id),
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY,
  employee_id text NOT NULL REFERENCES accounts(employee_id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE auth_attempts (
  key_hash bytea PRIMARY KEY,
  attempts integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX auth_attempts_expiry ON auth_attempts(expires_at);

CREATE TABLE projects (
  seq bigint GENERATED ALWAYS AS IDENTITY,
  data jsonb NOT NULL,
  id text GENERATED ALWAYS AS (data->>'id') STORED PRIMARY KEY,
  name text GENERATED ALWAYS AS (data->>'name') STORED NOT NULL,
  owner_id text GENERATED ALWAYS AS (data->>'ownerId') STORED NOT NULL REFERENCES employees(id)
);

CREATE TABLE tasks (
  seq bigint GENERATED ALWAYS AS IDENTITY,
  data jsonb NOT NULL,
  id text GENERATED ALWAYS AS (data->>'id') STORED PRIMARY KEY,
  title text GENERATED ALWAYS AS (data->>'title') STORED NOT NULL,
  status text GENERATED ALWAYS AS (data->>'status') STORED NOT NULL,
  project_id text GENERATED ALWAYS AS (data->>'projectId') STORED NOT NULL REFERENCES projects(id),
  assignee_id text GENERATED ALWAYS AS (data->>'assigneeId') STORED NOT NULL REFERENCES employees(id)
);
CREATE INDEX tasks_project ON tasks(project_id);
CREATE INDEX tasks_assignee ON tasks(assignee_id);

CREATE TABLE invitations (
  seq bigint GENERATED ALWAYS AS IDENTITY,
  data jsonb NOT NULL,
  id text GENERATED ALWAYS AS (data->>'id') STORED PRIMARY KEY,
  email text GENERATED ALWAYS AS (lower(data->>'email')) STORED NOT NULL,
  status text GENERATED ALWAYS AS (data->>'status') STORED NOT NULL,
  project_id text GENERATED ALWAYS AS (data->>'projectId') STORED REFERENCES projects(id)
);
CREATE UNIQUE INDEX pending_email ON invitations(email) WHERE status = 'Pending';

CREATE TABLE invitation_tokens (
  invitation_id text PRIMARY KEY REFERENCES invitations(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE mistakes (
  seq bigint GENERATED ALWAYS AS IDENTITY,
  data jsonb NOT NULL,
  id text GENERATED ALWAYS AS (data->>'id') STORED PRIMARY KEY,
  project_id text GENERATED ALWAYS AS (data->>'projectId') STORED NOT NULL REFERENCES projects(id),
  member_id text GENERATED ALWAYS AS (data->>'memberId') STORED NOT NULL REFERENCES employees(id)
);

CREATE TABLE threads (
  seq bigint GENERATED ALWAYS AS IDENTITY,
  data jsonb NOT NULL,
  id text GENERATED ALWAYS AS (data->>'id') STORED PRIMARY KEY,
  project_id text GENERATED ALWAYS AS (data->>'projectId') STORED NOT NULL REFERENCES projects(id),
  author_id text GENERATED ALWAYS AS (data->>'authorId') STORED NOT NULL REFERENCES employees(id)
);

CREATE TABLE activity (
  seq bigint GENERATED ALWAYS AS IDENTITY,
  data jsonb NOT NULL,
  id text GENERATED ALWAYS AS (data->>'id') STORED PRIMARY KEY,
  actor_id text GENERATED ALWAYS AS (data->>'actorId') STORED NOT NULL REFERENCES employees(id),
  project_id text GENERATED ALWAYS AS (data->>'projectId') STORED REFERENCES projects(id),
  task_id text GENERATED ALWAYS AS (data->>'taskId') STORED REFERENCES tasks(id)
);

CREATE TABLE notifications (
  seq bigint GENERATED ALWAYS AS IDENTITY,
  data jsonb NOT NULL,
  id text GENERATED ALWAYS AS (data->>'id') STORED PRIMARY KEY,
  recipient_id text GENERATED ALWAYS AS (data->>'recipientId') STORED NOT NULL REFERENCES employees(id),
  project_id text GENERATED ALWAYS AS (data->>'projectId') STORED REFERENCES projects(id),
  task_id text GENERATED ALWAYS AS (data->>'taskId') STORED REFERENCES tasks(id)
);
CREATE INDEX notifications_recipient ON notifications(recipient_id);
