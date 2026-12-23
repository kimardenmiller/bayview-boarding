-- Extra charges on a booking request (Dec 23, 2026, on request).
--
-- Admin types lines in by hand after reading the feeding answer, e.g.
-- "Refrigerated food, $10 a day": [{description, perDay, days}]. Saved on
-- the stay at the amounts entered, so a later change never reprices it;
-- estimated_cost always includes them, so they carry into billing and
-- statements. No saved list of extras, no Pricing setting.
alter table public.stays
  add column if not exists extra_charges jsonb not null default '[]'::jsonb;

-- The Extra Charges text (the request card's Resend Confirmation):
-- admin-only, like the Statement template. The owner replies in the group
-- text with Kim & Estee; the stay stays pending until admin approves it.
alter table public.settings
  add column if not exists sms_extra_charges text not null default
    E'Hi {firstName}! Before we confirm {dogName}''s stay ({dropDate} to {pickDate}), here are the extra charges for the feeding you described:\n{extraCharges}\nUpdated estimated total: ${estimatedCost}.\nPlease reply in our group text with Kim & Estee to confirm. — Kim & Estee';

-- The Booking Confirmation lists any extra charges right after the
-- estimate. {extraChargesNote} is "" when a stay has none, so the text
-- is unchanged for every other stay. Only touches a template that still
-- has the sentence and doesn't already have the placeholder.
update public.settings
set sms_confirmation = replace(sms_confirmation, 'Estimated cost: ${estimatedCost}.', 'Estimated cost: ${estimatedCost}.{extraChargesNote}')
where sms_confirmation like '%Estimated cost: ${estimatedCost}.%'
  and sms_confirmation not like '%{extraChargesNote}%';
