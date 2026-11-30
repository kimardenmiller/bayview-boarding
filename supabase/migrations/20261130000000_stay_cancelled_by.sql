-- Who cancelled a stay (Nov 30, 2026 - admin can now cancel an approved
-- booking too, Suggested by Estee: "How to cancel a booking from the
-- admin side?"). 'client' = from My Stays (portal cancel), 'admin' = from
-- the admin panel (admin-data cancelStay). Null for every cancellation
-- before this column existed (all were client cancels or date-change
-- retirements - the admin panel already labels the latter from
-- replaces_stay_id) and for date-change retirements going forward.
alter table public.stays
  add column if not exists cancelled_by text
  check (cancelled_by in ('client', 'admin'));
