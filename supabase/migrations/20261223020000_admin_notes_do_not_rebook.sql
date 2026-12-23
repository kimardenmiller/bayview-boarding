-- Private notes and Do not rebook (Dec 23, 2026, on request).
--
-- Notes belong to the owner or the dog, not to one stay, so they carry
-- across stays. Admin only: written and read through admin-data alone.
-- lookup-client, portal and submit-booking each name the columns they
-- read or write, and none of them name these, so the notes never reach
-- My Stays, the booking form or a text, and a new booking never clears
-- them.
--
-- do_not_rebook flags a dog: a booking request for it (matched by owner
-- phone + dog name, which is how submit-booking finds the dog row) shows a
-- "Do not rebook" warning on its request card. A warning only - admin can
-- still approve.
alter table public.owners
  add column if not exists admin_notes text;

alter table public.dogs
  add column if not exists admin_notes text,
  add column if not exists do_not_rebook boolean not null default false;
