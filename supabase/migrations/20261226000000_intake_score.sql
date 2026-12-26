-- Intake screening score (Dec 26, 2026, on request).
--
-- Five new dog answers (hiking miles, weight, medications, house trained,
-- and - when the dog eats more than kibble - how many refrigerated/fresh
-- ingredients and toppers/supplements), on `dogs` (the always-current
-- profile) and on `stay_dogs` (the frozen per-stay snapshot), the same
-- split as every other dog answer.
--
-- stay_dogs also keeps the score worked out at submission (0-100) and the
-- lines that took points off ([{label, points}]), so a later change to the
-- point values (supabase/functions/_shared/intakeScore.ts) never changes an
-- old score. Admin-only: no portal/lookup/text ever reads these two.
-- Null on every older stay, which admin shows as "Not scored".

alter table public.dogs
  add column if not exists hike_miles numeric check (hike_miles >= 0),
  add column if not exists weight_lbs numeric check (weight_lbs > 0),
  add column if not exists medication_count integer check (medication_count >= 0),
  add column if not exists house_trained text check (house_trained in ('yes', 'no')),
  add column if not exists fresh_food_count integer check (fresh_food_count >= 0),
  add column if not exists topper_count integer check (topper_count >= 0);

alter table public.stay_dogs
  add column if not exists hike_miles numeric check (hike_miles >= 0),
  add column if not exists weight_lbs numeric check (weight_lbs > 0),
  add column if not exists medication_count integer check (medication_count >= 0),
  add column if not exists house_trained text check (house_trained in ('yes', 'no')),
  add column if not exists fresh_food_count integer check (fresh_food_count >= 0),
  add column if not exists topper_count integer check (topper_count >= 0),
  add column if not exists intake_score integer check (intake_score between 0 and 100),
  add column if not exists intake_breakdown jsonb;
