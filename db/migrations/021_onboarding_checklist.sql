-- The Due filter and follow-up sort use the cached date before listing parsing.
-- Keep task history intact and refresh only dates affected by inactive checks.
WITH refreshed AS (
  SELECT id, COALESCE(LEAST(
    follow_up,
    CASE WHEN data #>> '{plan,licence}' = 'Submitted'
         THEN NULLIF(data #>> '{plan,licenceFollowUp}', '') END,
    (SELECT min(NULLIF(task->>'followUp', ''))
     FROM jsonb_each(data #> '{plan,tasks}') AS tasks(key, task)
     WHERE task->>'status' LIKE 'Waiting for %'
       AND key NOT IN ('notifyAM', 'readiness')
       AND NOT (key IN ('licenceCheck', 'licence') AND data #>> '{plan,licence}' = 'Not required'))
  ), '') AS next_date
  FROM onboarding_listings
  WHERE (data #> '{plan,tasks}') ?| ARRAY['notifyAM', 'readiness']
     OR (data #>> '{plan,licence}' = 'Not required'
         AND (data #> '{plan,tasks}') ?| ARRAY['licenceCheck', 'licence'])
  FOR UPDATE
)
UPDATE onboarding_listings AS listing
SET data = jsonb_set(listing.data, '{nextFollowUp}', to_jsonb(refreshed.next_date))
FROM refreshed
WHERE listing.id = refreshed.id
  AND COALESCE(listing.data->>'nextFollowUp', '') <> refreshed.next_date;
