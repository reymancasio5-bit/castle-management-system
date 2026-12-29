-- The Due filter and sort use the cached date before the app reads a listing.
-- Refresh it only when the retired Intake task supplied the earliest reminder.
UPDATE onboarding_listings
SET data = jsonb_set(data, '{nextFollowUp}', to_jsonb(COALESCE(LEAST(
  follow_up,
  CASE WHEN data #>> '{plan,licence}' = 'Submitted'
       THEN NULLIF(data #>> '{plan,licenceFollowUp}', '') END,
  (SELECT min(NULLIF(task->>'followUp', ''))
   FROM jsonb_each(data #> '{plan,tasks}') AS tasks(key, task)
   WHERE key <> 'notifyAM' AND task->>'status' LIKE 'Waiting for %'
     AND NOT (key = 'licence' AND data #>> '{plan,licence}' = 'Not required'))
), '')))
WHERE data #>> '{plan,tasks,notifyAM,status}' LIKE 'Waiting for %'
  AND data->>'nextFollowUp' = data #>> '{plan,tasks,notifyAM,followUp}';
