ALTER TABLE chat_calls
  ADD COLUMN caller_sharing boolean NOT NULL DEFAULT false,
  ADD COLUMN callee_sharing boolean NOT NULL DEFAULT false;

-- One meeting per group. The invitation deadline is independent of the
-- lifetime of the meeting, so members can still join from the conversation.
CREATE TABLE chat_meetings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL UNIQUE,
  caller_id text NOT NULL,
  video boolean NOT NULL,
  phase text NOT NULL DEFAULT 'ringing' CHECK (phase IN ('ringing', 'active', 'declined')),
  ring_until timestamptz NOT NULL DEFAULT now() + interval '45 seconds',
  responded text[] NOT NULL,
  FOREIGN KEY (conversation_id, caller_id) REFERENCES chat_members(conversation_id, employee_id) ON DELETE CASCADE,
  UNIQUE (id, conversation_id)
);

-- The public participant ID changes on every join. The private tab token
-- authorizes updates to just this participant's media and signaling.
CREATE TABLE chat_meeting_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  employee_id text NOT NULL,
  tab uuid NOT NULL,
  camera boolean NOT NULL,
  sharing boolean NOT NULL DEFAULT false,
  seen_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (meeting_id, conversation_id) REFERENCES chat_meetings(id, conversation_id) ON DELETE CASCADE,
  FOREIGN KEY (conversation_id, employee_id) REFERENCES chat_members(conversation_id, employee_id) ON DELETE CASCADE,
  UNIQUE (meeting_id, employee_id)
);
CREATE INDEX chat_meeting_employee ON chat_meeting_participants(employee_id);

CREATE TABLE chat_meeting_signals (
  sender uuid NOT NULL REFERENCES chat_meeting_participants(id) ON DELETE CASCADE,
  recipient uuid NOT NULL REFERENCES chat_meeting_participants(id) ON DELETE CASCADE,
  description text,
  candidates jsonb NOT NULL DEFAULT '[]',
  PRIMARY KEY (sender, recipient),
  CHECK (sender <> recipient)
);
CREATE INDEX chat_meeting_recipient ON chat_meeting_signals(recipient);

-- A ringing meeting needs its caller. Once answered it needs any two
-- participants. A lone browser cannot keep an abandoned meeting alive.
CREATE VIEW chat_meeting_status AS
SELECT m.id, m.conversation_id, m.ring_until, m.responded,
  CASE WHEN m.phase = 'declined' THEN 'declined'
       WHEN expiry.deadline IS NULL OR expiry.deadline <= now() THEN 'ended'
       ELSE m.phase END AS state,
  jsonb_build_object('id', m.id, 'conversationId', m.conversation_id, 'video', m.video,
    'expiresAt', expiry.deadline, 'groupName', c.name,
    'peer', jsonb_build_object('id', e.id, 'name', e.data->>'name',
      'initials', e.data->>'initials', 'color', e.data->>'color')) AS info
FROM chat_meetings m
JOIN chat_conversations c ON c.id = m.conversation_id AND c.kind = 'group'
JOIN employees e ON e.id = m.caller_id
LEFT JOIN LATERAL (
  SELECT CASE WHEN m.phase = 'ringing' THEN m.ring_until
              ELSE p.seen_at + interval '90 seconds' END AS deadline
  FROM chat_meeting_participants p WHERE p.meeting_id = m.id
  ORDER BY p.seen_at DESC OFFSET (CASE WHEN m.phase = 'active' THEN 1 ELSE 0 END) LIMIT 1
) expiry ON true;
