-- Clearing a chat is personal. Keep both membership and the highest cleared
-- cursor when the chat is reopened or someone sends another message.
ALTER TABLE chat_members
  ADD COLUMN archived boolean NOT NULL DEFAULT false,
  ADD COLUMN hidden boolean NOT NULL DEFAULT false,
  ADD COLUMN cleared_through bigint NOT NULL DEFAULT 0,
  ADD COLUMN personal_version bigint NOT NULL DEFAULT 0;

-- Only messages that have been archived or hidden need a preference row.
CREATE TABLE chat_message_preferences (
  conversation_id uuid NOT NULL,
  employee_id text NOT NULL,
  message_id bigint NOT NULL,
  state text NOT NULL CHECK (state IN ('archived', 'deleted')),
  PRIMARY KEY (conversation_id, employee_id, message_id),
  FOREIGN KEY (conversation_id, employee_id) REFERENCES chat_members(conversation_id, employee_id) ON DELETE CASCADE,
  FOREIGN KEY (conversation_id, message_id) REFERENCES chat_messages(conversation_id, id) ON DELETE CASCADE
);
CREATE INDEX chat_preferences_message ON chat_message_preferences(message_id);

-- History, reply previews, attachments and mutations share one visibility rule.
-- Callers must scope viewer_id to the authenticated member.
CREATE VIEW chat_visible_messages AS
SELECT me.employee_id AS viewer_id, m.*, COALESCE(pref.state = 'archived', false) AS archived
FROM chat_members me
JOIN chat_messages m ON m.conversation_id = me.conversation_id AND m.id > me.cleared_through
LEFT JOIN chat_message_preferences pref ON pref.conversation_id = m.conversation_id
  AND pref.employee_id = me.employee_id AND pref.message_id = m.id
WHERE pref.state IS DISTINCT FROM 'deleted';
