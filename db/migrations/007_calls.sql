-- Signaling only. Audio and video never pass through the database.
CREATE TABLE chat_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL,
  caller_id text NOT NULL,
  callee_id text NOT NULL,
  caller_tab uuid NOT NULL,
  callee_tab uuid,
  video boolean NOT NULL,
  state text NOT NULL DEFAULT 'ringing' CHECK (state IN ('ringing', 'active', 'declined', 'ended')),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '45 seconds',
  caller_seen timestamptz NOT NULL DEFAULT now(),
  callee_seen timestamptz,
  offer text,
  answer text,
  caller_ice jsonb NOT NULL DEFAULT '[]',
  callee_ice jsonb NOT NULL DEFAULT '[]',
  caller_camera boolean NOT NULL DEFAULT false,
  callee_camera boolean NOT NULL DEFAULT false,
  CHECK (caller_id <> callee_id),
  FOREIGN KEY (conversation_id, caller_id) REFERENCES chat_members(conversation_id, employee_id) ON DELETE CASCADE,
  FOREIGN KEY (conversation_id, callee_id) REFERENCES chat_members(conversation_id, employee_id) ON DELETE CASCADE
);
CREATE INDEX chat_calls_callee ON chat_calls(callee_id, expires_at);
CREATE INDEX chat_calls_caller ON chat_calls(caller_id, expires_at);
CREATE INDEX chat_calls_expiry ON chat_calls(expires_at);
