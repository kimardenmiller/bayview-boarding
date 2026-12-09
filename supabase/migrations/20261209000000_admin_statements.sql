-- Statements (Dec 9, 2026, admin redesign step 3): one text covering all
-- of an owner's unbilled stays, instead of one billing text per stay.
-- admin-data's billStatement stamps every stay on the statement with the
-- same statement_id (and billed_at); Awaiting Payment shows them as one
-- statement, and Mark Paid pays them together.
alter table public.stays
  add column if not exists statement_id uuid;

create index if not exists stays_statement_id_idx on public.stays (statement_id)
  where statement_id is not null;

-- The Statement template, admin-editable on the Messages tab like every
-- other SMS template - but admin-only in the settings function (never in
-- the public read), since only the admin panel sends one. The payment
-- line is the Billing template's own, copied exactly.
alter table public.settings
  add column if not exists sms_statement text not null default
    E'Hi {firstName}! Thank you for visiting Bayview Boarding. Here is your statement for all stays not yet billed:\n{billingBreakdown}\nTotal: ${finalCost}\nYou can make payment on Venmo @Kim-Miller or Zelle @(650) 302-0731. Please leave us a review: https://g.page/r/CX9YK-LEWX_nEAI/review\n— Kim & Estee';
