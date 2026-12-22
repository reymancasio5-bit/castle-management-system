-- Membership is independent of workspace roles and requires a registered account.
CREATE TABLE chat_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('direct', 'group')),
  name text,
  direct_key text UNIQUE,
  version bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((kind = 'direct' AND direct_key IS NOT NULL AND name IS NULL)
      OR (kind = 'group' AND direct_key IS NULL AND name IS NOT NULL))
);

CREATE TABLE chat_members (
  conversation_id uuid NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  employee_id text NOT NULL REFERENCES accounts(employee_id),
  read_through bigint NOT NULL DEFAULT 0,
  typing_until timestamptz,
  pinned boolean NOT NULL DEFAULT false,
  muted boolean NOT NULL DEFAULT false,
  PRIMARY KEY (conversation_id, employee_id)
);
CREATE INDEX chat_members_by_employee ON chat_members(employee_id, conversation_id);

CREATE TABLE chat_presence (
  employee_id text PRIMARY KEY REFERENCES accounts(employee_id) ON DELETE CASCADE,
  seen_at timestamptz NOT NULL DEFAULT now()
);

-- Numeric cursors give a stable order, even for messages sent in the same millisecond.
CREATE TABLE chat_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id uuid NOT NULL,
  sender_id text NOT NULL,
  nonce uuid NOT NULL,
  body text NOT NULL,
  reply_to bigint,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  edited_at timestamptz,
  deleted_at timestamptz,
  UNIQUE (conversation_id, sender_id, nonce),
  UNIQUE (conversation_id, id),
  FOREIGN KEY (conversation_id, sender_id) REFERENCES chat_members(conversation_id, employee_id) ON DELETE CASCADE,
  FOREIGN KEY (conversation_id, reply_to) REFERENCES chat_messages(conversation_id, id)
);

CREATE TABLE chat_reactions (
  message_id bigint NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  employee_id text NOT NULL REFERENCES accounts(employee_id),
  emoji text NOT NULL,
  PRIMARY KEY (message_id, employee_id)
);

CREATE TABLE chat_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id bigint NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  position smallint NOT NULL,
  name text NOT NULL,
  image_type text CHECK (image_type IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp')),
  contents bytea NOT NULL CHECK (octet_length(contents) BETWEEN 1 AND 4194304),
  UNIQUE (message_id, position)
);
