-- New booking-form questions (Dec 23, 2026, on request).
--
-- Each dog: other behaviors (free text, "None" if none), recall (yes/no
-- plus optional detail) and feeding (eats more than kibble yes/no plus
-- optional detail). Saved on the dog's always-current profile AND on each
-- stay's own stay_dogs snapshot, same split as aggression/health. Older
-- rows stay null, which the admin stay card shows as "Not answered."
--
-- Each stay: up to 2 meet-and-greet choices a NEW owner offered
-- ([{date: 'YYYY-MM-DD', time: 'HH:MM'}]). submit-booking only saves them
-- when the phone matched no existing owner.

alter table public.dogs
  add column if not exists behaviors text,
  add column if not exists recall text check (recall in ('yes', 'no')),
  add column if not exists recall_detail text,
  add column if not exists eats_extras text check (eats_extras in ('yes', 'no')),
  add column if not exists feeding_detail text;

alter table public.stay_dogs
  add column if not exists behaviors text,
  add column if not exists recall text check (recall in ('yes', 'no')),
  add column if not exists recall_detail text,
  add column if not exists eats_extras text check (eats_extras in ('yes', 'no')),
  add column if not exists feeding_detail text;

alter table public.stays
  add column if not exists meet_greet_options jsonb;
