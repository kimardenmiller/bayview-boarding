-- A second pickup text, 2 hours before each stay's real pickup moment
-- (Nov 30, 2026, on request): "your pickup time is almost here - please
-- group-text us your ETA once you're en route". Sent by the same
-- send-pickup-reminders cron run (every 15 minutes) as the 24-hour one,
-- as a second pass - see that function.

-- Same once-only marker as pickup_reminder_sent_at, for this text.
alter table public.stays
  add column if not exists pickup_soon_reminder_sent_at timestamptz;

-- Admin-editable like every other SMS template. The "shared group thread
-- mentioned below" is the shared footer ("...please group-text Kim
-- {primaryManagerPhone} & Estee {secondaryManagerPhone}"), which
-- send-confirmation appends to every message.
alter table public.settings
  add column if not exists sms_pickup_soon text not null default
    'Hi {firstName}! {dogName}''s pickup time ({pickupTime}) is almost here. When you''re en route, please text us on the shared group thread mentioned below with your ETA! 😊 — Kim & Estee';

-- "Due" = approved, not yet sent, pickup strictly in the future and at
-- most 2 hours away (Pacific time, DST-safe - same reasoning as
-- due_pickup_reminder_stay_ids).
create or replace function public.due_pickup_soon_reminder_stay_ids()
returns setof uuid
language sql
stable
as $$
  select id from public.stays
  where pickup_soon_reminder_sent_at is null
    and approval_status = 'approved'
    and (check_out::timestamp + coalesce(pickup_time, time '09:00:00'))
        at time zone 'America/Los_Angeles' <= now() + interval '2 hours'
    and (check_out::timestamp + coalesce(pickup_time, time '09:00:00'))
        at time zone 'America/Los_Angeles' > now();
$$;

-- The 24-hour "see you tomorrow" text now stops at 2 hours out: inside
-- that, the text above covers it, so a stay approved or edited to a
-- pickup an hour away doesn't get both texts back to back.
create or replace function public.due_pickup_reminder_stay_ids()
returns setof uuid
language sql
stable
as $$
  select id from public.stays
  where pickup_reminder_sent_at is null
    and approval_status = 'approved'
    and (check_out::timestamp + coalesce(pickup_time, time '09:00:00'))
        at time zone 'America/Los_Angeles' <= now() + interval '24 hours'
    and (check_out::timestamp + coalesce(pickup_time, time '09:00:00'))
        at time zone 'America/Los_Angeles' > now() + interval '2 hours';
$$;
