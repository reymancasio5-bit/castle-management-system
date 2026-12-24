-- Keep the original checklist, history and files. Existing "Live" records stay closed.
ALTER TABLE onboarding_listings DROP CONSTRAINT onboarding_listings_stage_check;
UPDATE onboarding_listings
SET data = jsonb_set(data, '{stage}', to_jsonb((CASE stage
  WHEN 'Collecting details' THEN 'Listing Preparation'
  WHEN 'Listing setup' THEN 'Listing Creation'
  WHEN 'Review' THEN 'Listing Verification'
END)::text))
WHERE stage IN ('Collecting details', 'Listing setup', 'Review');
ALTER TABLE onboarding_listings ADD CONSTRAINT onboarding_listings_stage_check CHECK
  (stage IN ('Intake','Listing Preparation','Readiness Review','Listing Creation',
             'Listing Verification','Go-Live & Handover','Live'));
