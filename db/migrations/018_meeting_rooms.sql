-- A room launched from Meet has a name and its own short-lived invitation list.
-- Existing group calls continue to use the conversation and its membership.
ALTER TABLE chat_meetings
  ALTER COLUMN conversation_id DROP NOT NULL,
  ADD COLUMN room_name text,
  ADD CHECK ((conversation_id IS NOT NULL AND room_name IS NULL)
          OR (conversation_id IS NULL AND room_name IS NOT NULL AND length(room_name) BETWEEN 1 AND 80)),
  ADD FOREIGN KEY (caller_id) REFERENCES accounts(employee_id) ON DELETE CASCADE;

-- The existing composite foreign keys still enforce group membership. Since
-- they do not apply to NULL conversation IDs, give every participant direct
-- references to its meeting and employee as well.
ALTER TABLE chat_meeting_participants
  ALTER COLUMN conversation_id DROP NOT NULL,
  ADD FOREIGN KEY (meeting_id) REFERENCES chat_meetings(id) ON DELETE CASCADE,
  ADD FOREIGN KEY (employee_id) REFERENCES accounts(employee_id) ON DELETE CASCADE;

CREATE TABLE chat_meeting_invitees (
  meeting_id uuid NOT NULL REFERENCES chat_meetings(id) ON DELETE CASCADE,
  employee_id text NOT NULL REFERENCES accounts(employee_id) ON DELETE CASCADE,
  PRIMARY KEY (meeting_id, employee_id)
);
CREATE INDEX chat_meeting_invitee_employee ON chat_meeting_invitees(employee_id);

CREATE VIEW chat_meeting_roster AS
SELECT m.id AS meeting_id, member.employee_id
FROM chat_meetings m JOIN chat_members member ON member.conversation_id = m.conversation_id
UNION ALL
SELECT meeting_id, employee_id FROM chat_meeting_invitees;

CREATE OR REPLACE VIEW chat_meeting_status AS
SELECT m.id, m.conversation_id, m.ring_until, m.responded,
  CASE WHEN m.phase = 'declined' THEN 'declined'
       WHEN expiry.deadline IS NULL OR expiry.deadline <= now() THEN 'ended'
       ELSE m.phase END AS state,
  jsonb_build_object('id', m.id, 'conversationId', m.conversation_id, 'video', m.video,
    'expiresAt', expiry.deadline, 'groupName', COALESCE(m.room_name, c.name),
    'peer', jsonb_build_object('id', e.id, 'name', e.data->>'name',
      'initials', e.data->>'initials', 'color', e.data->>'color')) AS info
FROM chat_meetings m
LEFT JOIN chat_conversations c ON c.id = m.conversation_id AND c.kind = 'group'
JOIN employees e ON e.id = m.caller_id
LEFT JOIN LATERAL (
  SELECT CASE WHEN m.phase = 'ringing' THEN m.ring_until
              ELSE p.seen_at + interval '90 seconds' END AS deadline
  FROM chat_meeting_participants p WHERE p.meeting_id = m.id
  ORDER BY p.seen_at DESC OFFSET (CASE WHEN m.phase = 'active' THEN 1 ELSE 0 END) LIMIT 1
) expiry ON true
WHERE m.conversation_id IS NULL OR c.id IS NOT NULL;
