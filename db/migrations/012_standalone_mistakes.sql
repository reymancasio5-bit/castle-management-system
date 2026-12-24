-- Keep the member foreign key. The old project reference must no longer
-- prevent deleting a project or creating a record before any project exists.
ALTER TABLE mistakes DROP COLUMN project_id;

-- Use the member's current team where no team was captured. Leave old JSON
-- project IDs readable by the previous app while the new version rolls out.
UPDATE mistakes AS m
SET data = m.data || jsonb_build_object('team', e.data->>'team')
FROM employees AS e
WHERE e.id = m.member_id AND NOT (m.data ? 'team');
