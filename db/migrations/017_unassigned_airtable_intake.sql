-- Retire only the integration default. Existing listing assignments, webhook
-- credentials and delivery receipts remain unchanged.
ALTER TABLE airtable_intake DROP COLUMN assignee_id;

-- Imported activity has no employee author. Retain the employee foreign key
-- for human activity, including subsequent specialist assignments.
ALTER TABLE employees ADD CONSTRAINT employees_airtable_reserved CHECK (id <> 'airtable');
ALTER TABLE onboarding_events DROP COLUMN actor_id,
  ADD COLUMN actor_id text GENERATED ALWAYS AS
    (NULLIF(NULLIF(data->>'actorId', 'deleted'), 'airtable')) STORED REFERENCES employees(id);
