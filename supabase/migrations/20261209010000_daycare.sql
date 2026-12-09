-- Daycare (Dec 9, 2026, admin redesign step 4): a one-day drop-in visit
-- (one date, a start and end time) booked by an admin from the owner's
-- page in Admin > Clients - never from the public booking form, and
-- never shown in My Stays.

-- 1. Per-owner access, off for everyone (existing owners included) until
-- an admin turns it on. daycare_rate overrides the default rate for this
-- owner only; null means use settings.daycare_rate.
alter table public.owners
  add column if not exists daycare_enabled boolean not null default false,
  add column if not exists daycare_rate numeric;

update public.owners set daycare_enabled = false where daycare_enabled is distinct from false;

alter table public.owners
  drop constraint if exists owners_daycare_rate_positive;
alter table public.owners
  add constraint owners_daycare_rate_positive check (daycare_rate is null or daycare_rate > 0);

-- 2. Stays: boarding (every existing stay) or daycare. day_rate is the
-- rate a daycare stay was priced at, saved so reopening it never
-- reprices it (boarding stays don't use it). waiver_stay_id points a
-- daycare stay (which has no signature of its own - it's signed "Booked
-- by admin") at the owner's most recent stay with a signed waiver.
alter table public.stays
  add column if not exists stay_type text not null default 'boarding',
  add column if not exists day_rate numeric,
  add column if not exists waiver_stay_id uuid references public.stays(id);

alter table public.stays
  drop constraint if exists stays_stay_type_check;
alter table public.stays
  add constraint stays_stay_type_check check (stay_type in ('boarding', 'daycare'));

-- 3. Settings: the default daycare day rate (Pricing tab) and the Daycare
-- Billing template (Messages tab). Both admin-only in the settings
-- function, since nothing public uses them. The payment line is the
-- Billing template's own, copied exactly.
alter table public.settings
  add column if not exists daycare_rate numeric not null default 55,
  add column if not exists sms_daycare_billing text not null default
    E'Hi {firstName}! Thank you for bringing {dogName} to daycare at Bayview Boarding on {dropDate}. Here''s your billing detail:\n{billingBreakdown}\nTotal: ${finalCost}\nYou can make payment on Venmo @Kim-Miller or Zelle @(650) 302-0731. Please leave us a review: https://g.page/r/CX9YK-LEWX_nEAI/review\n— Kim & Estee';

alter table public.settings
  drop constraint if exists settings_daycare_rate_positive;
alter table public.settings
  add constraint settings_daycare_rate_positive check (daycare_rate > 0);

-- 4. No reminder texts for daycare (decided Dec 9, 2026). Each function
-- is unchanged from its latest version except for the stay_type filter.
create or replace function public.due_dropoff_reminder_stay_ids()
returns setof uuid
language sql
stable
as $$
  select id from public.stays
  where reminder_sent_at is null
    and approval_status = 'approved'
    and stay_type = 'boarding'
    and (check_in::timestamp + coalesce(drop_time, time '09:00:00'))
        at time zone 'America/Los_Angeles' <= now() + interval '24 hours'
    and (check_in::timestamp + coalesce(drop_time, time '09:00:00'))
        at time zone 'America/Los_Angeles' > now();
$$;

create or replace function public.due_pickup_reminder_stay_ids()
returns setof uuid
language sql
stable
as $$
  select id from public.stays
  where pickup_reminder_sent_at is null
    and approval_status = 'approved'
    and stay_type = 'boarding'
    and (check_out::timestamp + coalesce(pickup_time, time '09:00:00'))
        at time zone 'America/Los_Angeles' <= now() + interval '24 hours'
    and (check_out::timestamp + coalesce(pickup_time, time '09:00:00'))
        at time zone 'America/Los_Angeles' > now() + interval '2 hours';
$$;

create or replace function public.due_pickup_soon_reminder_stay_ids()
returns setof uuid
language sql
stable
as $$
  select id from public.stays
  where pickup_soon_reminder_sent_at is null
    and approval_status = 'approved'
    and stay_type = 'boarding'
    and (check_out::timestamp + coalesce(pickup_time, time '09:00:00'))
        at time zone 'America/Los_Angeles' <= now() + interval '2 hours'
    and (check_out::timestamp + coalesce(pickup_time, time '09:00:00'))
        at time zone 'America/Los_Angeles' > now();
$$;
