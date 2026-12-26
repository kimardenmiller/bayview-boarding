# Bayview Boarding — Project Brief for Claude

## What this is
A React web app for Bayview Boarding, a home-based dog boarding business run by 
Kim Miller and Estee Fletter at 210 Bayview Drive, San Rafael, CA.

## What it does
- Client intake form, a fixed 4 steps: owner info (name/phone/email/vet
  + a dog list), stay dates, waiver, signature. Vet is asked once on the
  owner page, not per dog (Sept 14 reorg, moved off the dog page Sept
  15). The owner page's dog list (replacing the old "Number of Dogs"
  number input Sept 17, 2026) shows each dog by name (falling back to
  "Dog N" while unnamed), with "Edit" (opens that dog's own full-profile
  page — breed/DOB/spay-neuter/aggression/health — inline, in place of
  the owner page, ending with "Done"/"← Back to Dogs") and "Delete"
  buttons, plus "+ Add Dog" (as many as you like, opens the new dog's
  page directly). Any dog failing dogIsComplete() shows a red "Needs
  updating" label next to its name (Sept 18, 2026) - previously the only
  sign was Continue staying disabled with no visible reason why, which
  especially mattered right after a returning-client lookup autofill
  (fills name/breed/DOB/spay-neuter but never aggression/health).
  Continue only enables once every listed dog passes its own
  required-field check, then goes straight to Stay Dates - dog pages
  are edited in place from this list rather than forced sequential
  top-level wizard steps (Sept 17, 2026 (4) reorg)
- Each dog's page has an optional photo picker, any number of photos
  (Sept 21, 2026, multiple since Sept 22, 2026, both on request - see
  Data model's dogs.photo_paths). Picking one or more files shows an
  instant local preview + thumbnail row and uploads each in the
  background right away (one at a time, not in parallel), never
  deferred to final submit - never required to advance, whether an
  upload is in flight or fails (a non-blocking per-photo error shows
  instead), with an individual remove button per photo before
  submitting. Every thumbnail, here and in admin, expands on hover up
  to the photo's own full resolution, viewport-capped so it can never
  spill off-screen (Sept 22, 2026, on request, enlarged further the
  same day on a follow-up request - `.dog-photo-thumb` in App.css,
  `position: fixed` + `width/height: auto` with a `max-width: 92vw;
  max-height: 92vh` cap, the same pattern as the About page gallery's
  `.about-gallery-img`). Visible to admin on the Requests
  card once submitted, and (since the underlying data is shared) on
  Unbilled Stays/Awaiting Payment/Past Stays too.
- Aggression/health questions warn visibly if left blank (previously
  required to advance but silently so - no message ever showed)
- Electronic waiver with e-signature (legally binding under E-SIGN / UETA)
- Supabase database saves all submissions
- Phone-number-based returning client lookup (Owner page's "Look up"
  button) — autofills name/email/vet and every known dog on file, growing
  the dog-page count to match
- Cost estimate based on drop-off/pick-up times at an admin-configurable
  day rate (default $105/day), holiday upcharge (default +30%),
  multi-dog discount (default 10% off each additional dog's nightly rate,
  uncapped), and minimum stay (default 1 day - Sept 24, 2026, on
  request: a stay shorter than this bills as exactly this many days, a
  FLOOR on the total, not rounding every partial day up - see
  calcCostBreakdown) — all four, plus the vet clinic list, the packing
  list, and the 3 SMS message templates, are loaded from Supabase on
  every page load (public read) and editable in the admin panel (Sept
  15 (4), packing list/SMS templates added Sept 16 (5) — see Data model
  below)
- Past check-in dates are rejected, client-side (StepDates) and
  server-side (submit-booking, the actual boundary); a same-day stay's
  pick-up must be after its drop-off (no such constraint across days)
- A submission is a REQUEST now, not an instant booking (Sept 21, 2026,
  on request - see Data model's approval_status). The "Book My Stay"
  button/CTA wording is unchanged; a boxed notice at the top of the
  actual booking page, above "Owner Information" ("You are booking a
  non-binding booking request..." - moved here from the landing page
  the same day, on request) and the rewritten confirmation screen
  ("Request received...") set that expectation instead. Every new stay
  starts approval_status 'pending'; admin
  approves or denies it from the new admin Requests section (see Admin
  panel below), which is what actually sends the real booking
  confirmation text (or a decline) - the client's immediate text at
  submission is a separate, distinct "request received" message.
- Twilio SMS: booking confirmations (sent once admin approves a
  request, not at submission - Sept 21, 2026), stay reminders (a cron
  job checks every 15 minutes and texts each stay exactly 24 hours
  before its own real drop-off moment, Sept 16, 2026, precise timing
  added Sept 26 - see supabase/functions/send-reminders and Data
  model's Reminder timing), pickup reminders (the same idea for the
  24 hours before check-out's pickup moment instead of check-in's
  drop-off, Sept 17 - see supabase/functions/send-pickup-reminders),
  a second "pickup time is almost here - group-text us your ETA once
  en route" text 2 hours before pickup (Nov 30, 2026, on request - same
  cron run, settings.sms_pickup_soon, stays.pickup_soon_reminder_sent_at;
  the 24-hour text now stops at 2 hours out so a last-minute stay gets
  only this one), and billing texts (admin-
  triggered, editable final cost, not auto-sent — the estimate can be
  wrong by pickup). A2P 10DLC is APPROVED (confirmed via the API Sept
  16, 2026) - real sends actually go through. Every dollar amount is a
  whole dollar with commas, rounded up at exactly .50 ("$1,796", not
  "$1795.5" - formatDollars()). Every {dropTime}/{pickTime}/{pickupTime}
  placeholder is 12-hour AM/PM, no leading zero on the hour ("9:00 AM",
  not "09:00" - Oct 14, 2026, on request - formatTime12h() - the stored
  value and every `<input type="time">` in the admin UI stay plain
  24-hour HH:MM, this only reformats what actually goes out in a text).
  The billing text opens with "Thank you
  for visiting Bayview Boarding with {dogName}. Here's your billing
  detail:" instead of "{dogName} is/are ready for pickup" (the old
  framing read oddly for a days-later resend), followed by the actual
  line-item math - not just the final total - via {billingBreakdown}
  (formatCostBreakdownText in App.js, the plain-text twin of the
  on-screen CostBreakdown component). The drop-off reminder's packing
  list is one "• item" bullet per line, not a comma-separated sentence.
  Every outbound message ends with a single shared "Text Message
  Footer" ("Reply STOP to opt out...", admin-editable in Admin > SMS
  Message Templates, just below "Placeholders") appended once,
  server-side, by send-confirmation itself (Sept 18, 2026) - not stored
  in each of the 4 templates any more, so it can't drift or duplicate
  across them. Kim and Estee also get a text copy of every client-facing
  message sent, identifying who it went to (notifyOwnersOfClientText) -
  best-effort and awaited, never allowed to affect the client send's own
  success/failure.
- Admin panel TABS (Dec 9, 2026 redesign - supersedes the "top to
  bottom" order in the next bullet, whose per-section behavior is
  otherwise still accurate): Stays (Google Calendar resync button, then
  sub-tabs Current - dogs here now with pickup time, the default -
  Requests, Upcoming - approved, not started - Unbilled - FINISHED
  stays only now - Awaiting Payment, Past Stays), Clients (search by
  owner/dog/phone; an owner page with contact, dogs, Daycare box,
  Statement box, stay history as the same stay cards, signed waivers;
  Past Stays rows open it), Pricing (incl. Daycare Day Rate), Content
  (vets, packing list, About photos), Messages (footer, manager phones,
  every template incl. Statement and Daycare Billing), Updates (Dec 24,
  2026 - was Ideas, Bugs & Testers: a Change Log kept in the
  change_log table via admin-data's list/add/edit/deleteChangeLog, then
  Ideas & Bugs, then Testers). Every tab and sub-tab stays mounted (just `hidden`), so
  unsaved edits survive switching - tests must scope queries (e.g.
  within('.past-stays-section')) since a hidden tab's text is still in
  the DOM. Code: src/AdminPanel.js (sign-in + tab shell) and src/admin/
  (AdminData.js provider with every stay/statement action, api.js,
  stayLists.js - pure list building - StayCards.js, one file per tab,
  SettingsGate.js). The settings tabs fill ONLY from the admin settings
  read made at sign-in (`adminSettings`), never App's live settings, and
  lock with a Retry if that read failed - so the $105 fallback can never
  be saved over the real rate. Send Statement (owner page): one text
  (admin-only settings.sms_statement) listing every finished unbilled
  stay, then admin-data billStatement stamps them all billed with one
  stays.statement_id; Awaiting Payment shows a statement as one card
  whose Mark Paid sends one Payment Received text and pays every stay
  (markPaid with stayIds); a stay on an unpaid statement has no
  per-stay Send Billing Text/Mark Paid. Daycare (admin-only, Dec 9,
  2026): owners.daycare_enabled (default false) + daycare_rate
  override; only when on can admin "Book daycare (admin only)" (admin-
  data bookDaycare) - one date, start/end time, approved at once, NO
  texts of any kind (Cancel Stay on a daycare day is silent too, Dec 12), one timed calendar event (kept in
  calendar_dropoff_event_id), signature "Booked by admin" +
  stays.waiver_stay_id pointing at the owner's latest signed boarding
  stay, cost = rate x dogs with the 2nd-dog discount, the rate saved as
  stays.day_rate so it never reprices (boarding stays unchanged).
  stays.stay_type 'boarding'|'daycare'; My Stays (portal) and all 3
  reminder SQL functions exclude daycare. Billed with the normal Send
  Billing Text using settings.sms_daycare_billing (admin-only, like
  daycare_rate).
- Admin-booked overnight stays (Dec 14, 2026 - Suggested by Estee):
  the owner page's "Book a stay (admin)" (every owner, no switch) picks
  dogs, drop-off and pickup date/time; priced with calcCostBreakdown at
  the current Pricing settings (the panel sends the total; admin-data
  bookStay saves it as estimated_cost, no day_rate). Saved approved at
  once with its 3 calendar events, signed "Booked by admin" with
  waiver_stay_id like daycare (refused if the owner has no signed
  waiver). THEN the normal booking confirmation text is sent (save
  first here, since there's no stay to text about until it exists - a
  failed text just shows "didn't send"); the 24-hour/2-hour reminders
  come from the cron like any approved stay, and it shows in My Stays.
- Intake and admin round (Dec 23, 2026 - see FIXES.txt): each dog's
  page has a Behaviors group (aggression, other behaviors - required
  text, "None" if none - recall yes/no + detail), then feeding (eats
  more than kibble yes/no + detail), then health; a Yes on aggression or
  health needs its description. Saved on dogs AND stay_dogs (behaviors,
  recall, recall_detail, eats_extras, feeding_detail); a blank answer
  never erases a note already on the profile. A NEW owner (phone not on
  file) is asked for 2 meet-and-greet date/times on Stay Dates
  (stays.meet_greet_options, saved only when submit-booking finds no
  owner for the phone), shown at the top of the request card. Request
  cards take typed extra charge lines (stays.extra_charges
  [{description, perDay, days}], admin-data setExtraCharges, pending
  only; estimated_cost always includes them) with Save Charges and
  Resend Confirmation (admin-only settings.sms_extra_charges); the
  Booking Confirmation's {extraChargesNote} and the billing text list
  them. Private notes (owners.admin_notes, dogs.admin_notes) and a per-
  dog Do not rebook flag (dogs.do_not_rebook) live on the Clients owner
  page - admin-data only, never in My Stays/lookup/texts; a flagged
  dog's request card shows a warning (still approvable).
- Owner screen and dog fields (Dec 24, 2026 - see FIXES.txt): required
  fields on the owner screen and dog fields carry a red asterisk (Field's
  `required` prop) under a "* indicates a required field" legend - other
  booking screens don't have them yet. The vet dropdown's "Other — see
  notes" (VET_OTHER in calc.js) opens a required "Your vet's name" box;
  that name is submitted as the vet. The 4 dog Yes/No questions are
  paired checkboxes (YesNo in DogProfileFields), recall details are
  always required and the feeding routine is required after a Yes.
  Round 2 the same day: the dog list starts EMPTY ("+ Add your first
  dog"); a new dog carries isDraft until Done (Back drops it), and the
  form's update() accepts a function of the current value so dog edits
  never write back a stale list. A disabled Continue lists what's
  missing. Meet-and-greet choices must be future and 24+ hours before
  check-in + drop-off (meetGreetErrors). Every booking screen now has
  the legend and asterisks.
- Intake screening score (Dec 26, 2026): each dog's page also asks
  weight, hiking miles (0 and half miles fine), house trained (Yes/No),
  medications (a count, after health) and - after a Yes to "more than
  kibble" - how many refrigerated/fresh ingredients and toppers/
  supplements; all required. submit-booking scores each dog out of 100
  (supabase/functions/_shared/intakeScore.ts - INTAKE_SCORE_POINTS holds
  every point value, change them there only) and saves the score and
  its breakdown on stay_dogs (intake_score, intake_breakdown) with the
  answers, so a later point change never rescores an old stay. Admin
  only: every stay card shows "Intake score: N / 100" + See breakdown
  right under its title, on every list, without opening it ("Not
  scored" for older stays, nothing on daycare), each dog on the Clients
  owner page shows its latest score at the top, stay cards list the
  answers, and
  send-confirmation adds "Name: intake score N / 100" lines to Kim and
  Estee's copy of the request-received text only (read from the DB by
  stay_id - the score is never returned to the owner's browser, shown
  in My Stays, or put in any owner text). Guidance only, never blocks. The
  booking dog page shows every missing field in red, live, while Done
  is gray (Dec 26 round 2).
- Admin panel, top to bottom (reordered Sept 17 (2)(4), math/grouping
  Sept 18; "Requests" added above everything else Sept 21, 2026): a
  "Requests" section — every pending stay (a submission admin hasn't
  approved or denied yet), sorted earliest check-in first; each card
  expands to show the request's details, including each dog's own
  breed/DOB/aggression/health flags and photos (Sept 24, 2026 - every
  admin list shows this now, not just Past Stays, see below), plus an
  "Edit" toggle (Sept 24, 2026, on request - correctable dates/times/
  estimated cost, the same Daily Rate/Holiday Upcharge %/Recalculate
  machinery Unbilled Stays' own Edit already had; "Save" persists via
  admin-data's editStay action - deliberately never touches billed_at
  or approval_status, since correcting a request isn't a decision;
  "Cancel" discards), "Approve" (sends the real booking confirmation
  text, then marks it approved, then creates 3 Google Calendar events for
  the stay (an all-day block + a 30-min drop-off event + a 30-min pickup
  event) - Sept 25, 2026, on request, see Data model's
  stays.calendar_allday_event_id) and "Deny" (an optional typed reason,
  folded into a decline text sent before the stay is marked denied -
  same "text first, then persist" ordering as billing below; Edit
  replaces Approve/Deny with Save/Cancel while active, rather than
  showing both at once). Then an "Unbilled Stays" review list — every approved-
  but-never-billed stay, past, in-progress, or future, sorted earliest
  check-in first (previously limited to already-checked-out stays); each
  card is a
  one-line summary until clicked, which expands it to show the stay's
  details plus "Edit" (reveals correctable dates/times, and Daily
  Rate/Holiday Upcharge % fields defaulting to the site's own settings -
  Recalculate shows the full line-item math, not just the final number:
  nights × rate × dog multiplier (labeled with the actual discount %,
  not just "× N dogs" as if it were a flat multiply - that bare label
  read as a math error once a 2nd-dog discount was actually applied,
  fixed Sept 18, 2026), + holiday-night upcharge if any, = total - see
  calcCostBreakdown) and "Send Billing Text" (works with
  or without opening Edit first - see billed_at below). While Edit is
  open: "Save" persists the corrections via admin-data's editStay
  WITHOUT billing (which also re-syncs the stay's 3 Google Calendar
  events server-side) and closes the editor; "Cancel" discards the
  unsaved edits and closes (Oct 20-21, 2026 - Suggested by Estee: "When
  updating a booking to change the pick up or drop off times, it does
  not update the calendar"; Save/Cancel replaced a "Done Editing"
  button on request). Before this, Send Billing Text was the only way
  to persist an approved stay's edits - "Done Editing" just collapsed
  the card while leaving the local edit on screen, so it LOOKED saved
  but never reached the database or the calendar. The Requests card's
  Cancel now also genuinely discards (it used to just close, so a
  reopened Edit brought the old unsaved change back). Then "Awaiting
  Payment" (Sept 21, 2026, on request) — every billed-but-not-yet-paid
  stay, same card/Edit/Send Billing Text as Unbilled Stays (in case the
  billed amount needs correcting before payment comes in), plus a new
  "Mark Paid" button — sends a thank-you/review-request text first (Sept
  30, 2026, on request), same "text actually went out" ordering as
  billStay/approveStay/denyStay now (previously this was the one action
  with no client-facing text at all - just admin recording that payment
  arrived; see Data model's `settings` entry for the new sms_paid
  template). Below that, "Past Stays" — grouped by OWNER now, not
  by dog (Sept 18, 2026 - an owner with 2 dogs used to get 2 rows),
  scoped to fully billed AND PAID stays PLUS denied requests, both shown
  view-only (Sept 21, 2026): a paid stay shows "Paid" and a denied one
  shows "Rejected" (with its typed reason, if one was given) - neither
  has Edit/Send Billing Text any more, since both are closed records now
  (previously a denied request just vanished from admin entirely once
  decided, and a billed stay stayed editable/re-billable forever).
  Opening an owner lists their past stays as the exact same
  click-to-expand card Unbilled Stays/Awaiting Payment use (each card
  has an explicit "View"/"Hide" button - Sept 21, 2026 - previously the
  whole row was clickable with no visible sign of it) - a shared
  multi-dog stay shows as one card naming every dog. Every dog's own
  breed/DOB/aggression/health snapshot and photos show here too, same
  as every other list now (Sept 24, 2026 - previously only Past Stays
  actually showed this, see perDogEntryFor in App.js). A "Site
  Settings" header (Sept 18, 2026) then separates those day-to-day
  lookup sections (Requests/Unbilled Stays/Awaiting Payment/Past Stays)
  from everything below: a "💡 Ideas & Bugs" section
  (Sept 16 (8) — see feedback below) with an open-count badge, each
  submission's status buttons now also including a permanent "Delete"
  (Sept 18, 2026, no confirmation step - same pattern as testers'
  "remove" below) alongside them, and a
  "📢 Testers" section (Sept 17 — see testers below) to maintain a
  tester list and broadcast a personally-greeted SMS to all of them,
  then day rate/minimum-stay (Sept 24, 2026)/discount/holiday/vet-list/packing-list/about-photos/
  SMS-template settings (the packing list's items are editable in place
  and reorderable via Up/Down buttons, not just add/remove - Sept 19,
  2026; "About Photos" - Sept 21, 2026 - is the same idea plus a
  thumbnail and a file picker to upload a new one: Up/Down + alt-text
  edits stay local until "Save Photo Order", but Upload/Remove are each
  immediate - they touch real Supabase Storage files, not just this
  list, so leaving one half-done behind an unclicked Save risked
  orphaned files; the SMS Message Templates section now also holds the Text
  Message Footer editor and a "Manager 1/2 Phone" editor - relabeled
  Sept 19, 2026 from "Primary/Secondary Manager Phone" - for
  {primaryManagerPhone}/{secondaryManagerPhone} - renamed Sept 18, 2026
  from {kimPhone}/{esteePhone} - directly below it, both admin-only:
  see Data model's `settings` entry), both feedback/testers moved to the
  very bottom of the panel (Sept 17 (4)). Each stay card also still
  offers a "View waiver as signed" toggle when that stay has one (Sept
  16 (5) — see
  waiver_snapshot below). Reached via the nav menu's "Admin" item (Sept
  16, 2026 — reversed the earlier "no visible entry point" decision on
  request) or the bookmarked ?admin URL; either way it's still fully
  password-gated server-side
- An "About Us" section (content from the Bayview Boarding Rover
  profile — bio, home characteristics, photos, all 5-star reviews with
  dates linking out to Rover, an approximate-location map) lives directly
  on the landing page below the hero, not a separate page (merged Sept
  19, 2026 - Suggested by JK via Submit Idea: having to click through to
  read about them first, before ever seeing the booking button, was
  extra friction). The landing hero's "Learn more →" and the nav menu's
  "About Us" both scroll smoothly down to it (aboutSectionRef in App.js);
  from mid-booking, clicking the "Bayview Boarding" header wordmark
  returns to the landing page and then scrolls down to it the same way.
  Its photo gallery is admin-manageable now (Sept 21, 2026 - see Data
  model's settings.about_photos and Admin panel below), not a hardcoded
  array - the actual image files live in Supabase Storage instead of
  the git-tracked public/ folder. Right below the Rover review quotes,
  a "Leave us a Google review" link (Sept 26, 2026, on request, once
  the Business Profile itself existed - GOOGLE_REVIEW_URL in App.js,
  Google's own direct-to-review-form short link) points at a completely
  separate review pool from Rover - the one that actually counts toward
  Google's own local search ranking.
- Hamburger nav menu (every screen): Book a Stay, About Us, Contact Us,
  Submit Idea, Admin (Sept 16, 2026; Book a Stay moved to the top Sept
  16 (9)), Privacy Policy, Terms & Conditions (Sept 26, 2026, on
  request - real `<a target="_blank">` links to public/privacy.html/
  public/terms.html, not buttons, since they're plain static pages
  outside the SPA - open in a new tab so an in-progress booking is
  never lost. Previously only linked from index.html's `<noscript>`
  fallback, invisible to any real visitor - Google's own OAuth consent
  screen asking for reachable privacy policy/terms of service URLs is
  what surfaced that gap)
- A bookmarked `?book` URL (e.g. `https://bayviewboarding.com/?book`,
  Sept 26, 2026, on request - for Google Business Profile's own
  booking-link field, which wants customers dropped directly into a
  booking flow rather than a marketing page first) skips the landing
  page and opens straight to Owner Information - same
  `useState(() => new URLSearchParams(...))` pattern as the existing
  `?admin` URL just below. `?about` (scrolls to About Us), `?reviews`
  (scrolls to the review quotes, `id="reviews"`) and `?contact` (opens
  Contact Us) work the same way (Oct 23, 2026) - added for the Google
  Ads Performance Max campaign's sitelinks, each of which needs its own
  distinct URL landing on matching content.
- "My Stays" client portal (Oct 29-30, 2026, all 3 phases - spec in
  FIXES.txt NEXT CHANGE LIST item 2). Nav menu "My Stays" or `?portal`. A client logs in
  with their phone + a 6-digit texted code (no password), gets a
  183-day session token kept in localStorage (src/ClientPortal.js),
  and sees their own stays grouped Requested/Upcoming/Past/Declined/
  Cancelled with amounts and the waiver as signed. They can cancel
  (phase 2): a pending request is always free; an approved stay owes a
  % of its estimate by hours left before drop-off, per the admin-set
  3-tier settings.cancellation_policy (always the current policy, no
  per-stay snapshot - Kim's call), shown before confirming and on the
  booking form. A cancel deletes the stay's 3 calendar events and texts
  the client (+ the Kim/Estee copy); an owed fee lands in admin's
  Unbilled Stays (Send Fee Text / Waive Fee). Admin can cancel an
  approved, not-yet-billed stay too (Nov 30, 2026 - Suggested by
  Estee): "Cancel Stay" on its card opens a fee box prefilled from the
  policy (policyCancellationFee in calc.js), editable, $0 allowed;
  confirming texts the same "Stay Cancelled" message first, then
  admin-data cancelStay saves it and deletes the calendar events.
  Phase 3 (Oct 30): edit
  their email/vet and each dog's profile (not names/phone), "Book
  again" and "Change dates" open the booking form prefilled from their
  profile - a date change is a new pending request that replaces the
  original only once admin approves it (no fee; see Data model's
  stays.replaces_stay_id). All through the `portal` Edge Function - see
  Key files and Data model's stays.cancelled_at.
- "Contact Us" page — relays a name/email-or-phone/message submission to
  Kim & Estee by SMS via send-contact (Sept 16, 2026)
- "Submit Idea" page (Sept 16 (8), simplified (9)) — one open message box
  (name required, invites listing as many things as you like in it -
  deliberately no Type/category picker, which just confused a long list),
  persisted (not texted - see feedback below) so it's an actual triage
  queue in admin rather than scrollback in a text thread

## Data model (Sept 14, 2026 reorg)
`owners` (by phone) → `dogs` (owner's always-current profile) → `stays`
(one per booking) ← `stay_dogs` (join table; which dogs were on a stay,
each carrying its OWN frozen snapshot of that dog's profile as declared
and signed for that specific booking — deliberately separate from `dogs`,
since a later booking can update the profile without rewriting history).
The pre-reorg flat `stays` table (one row per booking, one dog's full
profile embedded directly) is kept as `stays_legacy` for reference; see
supabase/migrations/20260914000000_dog_profiles_reorg.sql for the full
rationale and the backfill that migrated existing data into the new shape.
Since find-or-create-by-phone/name needs a SELECT anon doesn't have, all
booking writes go through submit-booking (service role key) instead of a
direct client insert — see supabase/functions/submit-booking/index.ts.

`settings` (Sept 15 (4); packing_list/sms_confirmation/sms_reminder/
sms_billing added Sept 16 (5); sms_footer/primary_manager_phone/
secondary_manager_phone added Sept 18, 2026; default_broadcast_message
added Sept 19, 2026; sms_request_received/sms_denied/about_photos added
Sept 21, 2026; minimum_stay added Sept 24, 2026; sms_paid added Sept 30,
2026) is a singleton row (day
rate, minimum stay in days, multi-dog discount, holiday
upcharge, vet clinic list, packing list, the About page's photo list,
7 SMS templates, the shared footer, 2 manager phone numbers, the tester
broadcast's saved default message) - the admin-configurable values
calcCost/the vet dropdown/send-confirmation actually use, replacing
hardcoded constants (the SMS templates and packing list used to be
duplicated - once as a "reference copy" in src/settings.js, once for
real inside send-confirmation/index.ts - and had already started to
drift; now there's one source of truth). about_photos is a jsonb array
of `{path, alt}` - `path` is a file's location within the "about-photos"
Storage bucket, not the file itself (see Key files' about-photos entry
for uploads/deletes, which go through Storage directly, not this
column); App.js's `aboutPhotoSrc` resolves a path to an actual URL via
`supabase.storage.from('about-photos').getPublicUrl(path)`, a pure
string-construction call, not a network request. Unlike vets/
packing_list, an empty about_photos list is a legitimate state (no
non-empty-list validation on it in settings/index.ts). supabase/
functions/settings/index.ts splits its own column list in two:
PUBLIC_COLUMNS (everything above except the phone numbers and the
broadcast default) is what a plain, unauthenticated read returns -
every visitor needs current pricing/vet-list/templates/photos
(sms_request_received/sms_denied/about_photos included - the client's
own browser builds the request-received/denial texts same as the other
4, and needs the current photo list to render the About page at all) to
use the booking form and complete their own SMS sends; ADMIN_COLUMNS
(PUBLIC_COLUMNS + the phone numbers + default_broadcast_message) is
returned only when
the request carries the correct admin password, whether that's a write
(`updates` present) or a dedicated password-only read with no `updates`
(new Sept 18, 2026 - this is what lets Admin populate the 2 manager-
phone edit fields without a public read ever seeing them). Kim/Estee's
phone numbers used to stay
completely out of this table for exactly that "public read must never
leak a personal cell number" reason (they lived only as the
KIM_PHONE/ESTEE_PHONE Supabase secrets) - Sept 18, 2026 moved them into
`settings` anyway, now that the column-selection split above enforces
the same guarantee at the Edge Function level instead of by keeping the
data out of the database entirely; this was needed to make them
admin-editable via the UI at all (an Edge Function has no way to call
`supabase secrets set` on its own). send-confirmation still needs its
own direct DB read for these (it has no other way to get an
admin-authenticated response), which is also where it gets sms_footer
- see Key files. KIM_PHONE/ESTEE_PHONE secrets still exist and are
still used by receive-sms/send-contact/testers/feedback (out of scope
for the Sept 18 change - only send-confirmation's usage moved to the
new DB columns).

`stays.approval_status` (Sept 21, 2026 - 'pending'/'approved'/'denied',
default 'pending') is the new booking request/approval workflow (see
Rules for the standing habit that surfaced this as a Submit Idea
suggestion from Estee). Every stay that existed before this column was
added was backfilled to 'approved' (approved_at set to its original
submitted_at) - only genuinely new submissions start 'pending'.
`stays.approved_at`/`stays.denied_at` stamp when admin actually decided
(admin-data's approveStay/denyStay actions - see Key files), and
`stays.denial_reason` is admin's own optional typed-in explanation,
folded into the decline text via send-confirmation's {denialReason}
placeholder. Unbilled Stays/Past Stays both filter to
`approval_status = 'approved'` now - a pending or denied stay was never
a real booking, so it never shows up in either.

`stays.cancelled_at`/`cancellation_fee`/`cancellation_fee_waived_at`
(Oct 29, 2026) go with a 4th approval_status, 'cancelled' - set only by
the portal function's cancel action (a client cancelling from My
Stays). cancellation_fee is what's owed (0 = free); a waived fee keeps
its amount and just gets waived_at stamped. Billing it reuses billed_at/
paid_at (admin-data billCancellationFee, then markPaid); billStay/
editStay refuse a cancelled stay outright. `stays.cancelled_by`
(Nov 30, 2026) is 'client' (portal cancel) or 'admin' (admin-data
cancelStay), null for older rows and date-change retirements - Past
Stays labels the stay with it. The reminder SQL functions
are approved-only since the same migration - before that they never
checked approval_status at all.

`stays.replaces_stay_id` (Oct 30, 2026) marks a pending request as a
client's date change from My Stays, pointing at the stay it replaces.
Set only by submit-booking, and only with a valid portal session token
that owns the original (still pending/approved, not itself a pending
change). admin-data's approveStay then cancels the original (fee 0,
its 3 calendar events deleted); denying the change leaves it alone.

`stays.reminder_sent_at` (Sept 16, 2026) marks a stay's drop-off reminder
text as already sent, so the cron job (every 15 minutes since Sept 26,
2026 - see Reminder timing below) can't double-text someone on a
retried or overlapping run. `stays.pickup_reminder_sent_at` (Sept 17,
2026) is the same idea for the pickup-side reminder (see send-pickup-
reminders below) - a separate column since it's a separate cron/message.

`stays.billed_at` (Sept 17, 2026) marks a stay as billed - previously
nothing at all tracked whether a bill had been sent, so "which stays
still need billing" wasn't something the app could actually answer. Set
by admin-data's billStay action (see Rules/Key files) only once the
billing SMS has actually been sent successfully, never just on admin
clicking a button.

`stays.paid_at` (Sept 21, 2026) is the same idea one step further -
"billed" never answered "has this actually been paid?" Set by
admin-data's markPaid action once admin confirms payment actually
arrived. A billed-but-unpaid stay
shows in the admin "Awaiting Payment" section; once paid_at is set, it
moves to Past Stays as a closed, view-only record showing "Paid". Every
stay already billed before this column existed was backfilled to paid
(paid_at = billed_at) - same reasoning as the approval_status backfill
above. Originally the one admin decision with no client-facing text at
all; Sept 30, 2026 (on request) added a thank-you/review-request text
(settings.sms_paid, a new 7th SMS template - see the `settings` entry
above) sent client-side from AdminPanel.js's markPaid the moment before
the admin-data call, same "text actually went out first" ordering
billStay/approveStay/denyStay already used.

`stays.calendar_allday_event_id`/`calendar_dropoff_event_id`/
`calendar_pickup_event_id` (Sept 25, 2026, on request - "each confirmed
booking goes onto my calendar", then later the same day "add the event
as an all-day event + add a 30m event for pickup and drop") are the
Google Calendar API's own event ids for the 3 separate events a
confirmed booking gets: an all-day block spanning the whole boarding
duration (check_in through check_out inclusive - end.date is one day
past check_out, since Google's all-day end date is exclusive), plus a
30-minute event each at the actual drop-off time (check_in + drop_time)
and pickup time (check_out + pickup_time). All 3 are stamped by
admin-data's approveStay action once it successfully creates matching
events on a dedicated "Bayview Boarding" Google Calendar (not Kim's
primary one) - best-effort throughout, same reasoning as
notifyOwnersOfClientText (send-confirmation): a calendar hiccup never
blocks approving a stay. Each is kept specifically so billStay/editStay
can find and update that SAME event (not create a duplicate) whenever a
later correction touches check-in/check-out/drop/pickup - see
syncStayCalendarEvent in admin-data/index.ts, which syncs all 3
independently (a stay can have some but not all 3, e.g. right after the
Sept 25 split, before backfillCalendarEvents below has caught it up).
Null for every stay that predates this feature, that was denied/never
approved, or whose event creation failed (including on staging, which
has no Google credentials configured at all - same pattern as its
missing Twilio credentials, see Tech stack). This column was originally
a single `calendar_event_id` holding one timed event spanning the whole
stay; renamed to `calendar_allday_event_id` and split into 3 the same
day, before the feature had shipped to more than a handful of stays -
see supabase/migrations/20260925010000_stay_calendar_events_split.sql.
Auth is a personal Gmail OAuth refresh token (not a service account -
Google Workspace-only), obtained via a one-time manual authorization;
see FIXES.txt for the exact steps. The OAuth consent screen is
Published (Sept 26, 2026 - moved off Testing status specifically
because a Testing-status app's refresh tokens expire after 7 days;
Published ones don't).

`dogs.photo_paths`/`stay_dogs.photo_paths` (Sept 21, 2026 as a single
`photo_path`; replaced with a jsonb array Sept 22, 2026 to allow more
than one) let an owner upload photos of their dog during booking -
`dogs.photo_paths` is the current/always-up-to-date profile set (same
role as breed/DOB/spay-neuter there), `stay_dogs.photo_paths` is the
frozen per-stay snapshot, same reasoning as every other stay_dogs
snapshot column; a returning dog's whole set is only replaced when at
least one new photo is uploaded that submission, never cleared just
because this one didn't include any. The Storage bucket ("dog-photos")
is PRIVATE, unlike "about-photos" above - a client's own dog photo is
their data, not public marketing content - so admin views each one via
a signed URL resolved server-side in admin-data (every distinct path
across the whole response batch-signed in one call, 1-hour TTL,
re-signed fresh on every fetch) rather than a public bucket URL. The
owner's upload itself goes through a dedicated public/unauthenticated
Edge Function (dog-photos, upload only, no delete, unchanged by the
Sept 22 move to multiple - it already handled one file per call, the
client just calls it once per selected file) - same trust boundary as
submit-booking/feedback's own public writes, since a first-time visitor
has no password. See Key files.

`stays.waiver_snapshot` (Sept 16 (5), jsonb) captures the exact
WAIVER_SECTIONS content (array of {title, body}) as shown and signed at
submission time - deliberately NOT admin-editable (unlike everything
else in this section): the whole point is that a later edit to
src/waiver.js can never retroactively change what a past client is on
record as having agreed to. submit-booking requires a non-empty array;
admin can view it per-stay via a collapsed-by-default toggle.

`feedback` (Sept 16 (8), form simplified (9)) is the "Submit Idea" queue -
one row per tester submission (name required, contact optional, message,
status open|on_list|done|rejected - `on_list`/`rejected` renamed/added
Sept 18, 2026, replacing `considered`: "On List" once a submission is
promoted into FIXES.txt's NEXT CHANGE LIST, "Rejected" if decided
against; all 4 are still set manually, one click each, from Admin >
Ideas & Bugs). `category` (bug|idea|other) still exists as
a column and the Edge Function still accepts/validates it for backward
compatibility, but the form no longer sends it - every row defaults to
"idea" and admin no longer displays it; it's vestigial, not a real
feature. Same RLS-locked-with-zero-policies pattern as everything else;
public submit and password-gated list/status-update/delete (permanent,
no confirmation step - Sept 18, 2026, action: 'delete' alongside id in
the request body, distinguishing it from a status update) all go
through supabase/functions/feedback/index.ts (one function, same
"request shape decides the branch" style as settings). A public submit
now also texts
both Kim and Estee immediately (Sept 19, 2026, reversing the earlier
"deliberately not wired to any notification" decision - same Twilio
relay pattern send-contact uses, awaited so it can't be dropped by the
Edge Function's runtime tearing down after the response returns; a
failed text never turns a successful submission into an error). The
admin panel's open-count badge remains the fallback "something's new"
signal, plus a standing habit (see Rules) of checking this queue at the
start of any work session, same as FIXES.txt itself.

`testers` (Sept 17, 2026) is the tester broadcast list - name, phone,
email (optional), active (default true, no toggle in the UI yet - see
supabase/functions/testers/index.ts). Unlike settings/feedback, this one
has NO public branch at all: list/add/remove/notify are all admin-
password-gated (same shape as admin-data), since a phone number is
contact info nobody but Kim should read or add to. "notify" texts each
active tester their own personal "Hi {their first name}, " followed by
the composed message verbatim (buildTesterMessage) - the admin compose
box starts pre-filled with a saved default (settings.default_broadcast_
message, admin-only column, editable via a "Save as Default" button next
to Send - added Sept 19, 2026; DEFAULT_BROADCAST_MESSAGE in defaults.js
is now only the fallback used before that admin-authenticated fetch
resolves) that includes the live site link (staging, before it was
retired Oct 8, 2026 - see Staging environment) and "Submit Idea"
directions, fully editable before each send and reset back to the saved
default afterward, rather than a fixed server-side footer (that was the
Sept 17 design, replaced same-day once "Hi {name}," was added - a
server-appended footer would have meant the greeting landed at the very
end of the text instead of the start). Reuses the same Twilio sendSms
pattern as receive-sms/send-confirmation.

**Reproducing the reminder cron's secret** (Sept 16, 2026): the cron job
(supabase/migrations/20260916000000_stay_reminders_cron.sql) calls
send-reminders via pg_net with an x-cron-secret header, read from
`vault.decrypted_secrets where name = 'cron_secret'` - the actual value
is deliberately not in any git-tracked file. send-pickup-reminders (Sept
17, 2026) reuses this exact same secret/vault entry, just a second cron
schedule pointed at a different function - no separate secret needed.
If the cron job or the vault secret is ever lost/needs rotating:
generate a random value, run
`select vault.create_secret('<value>', 'cron_secret');` directly against
the live database (not saved as a migration), and
`supabase secrets set CRON_SECRET=<same value>` so the Edge Function can
check it. The migration only needs re-running if the cron.schedule()
call itself is dropped, not for a routine secret rotation.

**Reminder timing** (Sept 26, 2026, on request - "the pickup reminder
just went out to Tom Maddox, but pickup is not 24 hours away yet"):
both reminder crons originally ran once a day at a fixed time (~9am
Pacific) and matched stays by calendar date alone ("check_in/check_out
is tomorrow"), so a stay with a late drop-off/pickup time got reminded
anywhere from ~21 to 33+ hours early, not a consistent 24. Fixed by
replacing the date match with 2 SQL functions,
`due_dropoff_reminder_stay_ids()`/`due_pickup_reminder_stay_ids()`
(migration 20260926000000_reminder_due_functions.sql) - each computes
a stay's real drop-off/pickup MOMENT (date + time) in the business's
own Pacific timezone via `at time zone 'America/Los_Angeles'` and
returns only stays whose moment is now within 24 hours; this can't be
done reliably in plain JS against a named timezone (DST), which is why
it lives in Postgres rather than in the Edge Function itself. Both
functions are deployed to staging too (needed for the functions to work
there at all if manually invoked), but the cron schedule that calls
them on a timer is production-only, same as before - see the next
paragraph and Staging environment below.
The cron schedule itself was also changed (migration
20260926000001_reminder_cron_15min.sql) from once daily to every 15
minutes (`send-stay-reminders-every-15-min`/
`send-stay-pickup-reminders-every-15-min`, replacing
`send-stay-reminders-daily`/`send-pickup-reminders-daily` - the old
job names are unscheduled first, conditionally, so this migration
doesn't error on a database that never had them, e.g. staging), since a
precise 24-hour window is meaningless if the job checking it only runs
once a day.

A second bug in these same 2 functions surfaced Oct 8, 2026: "we
generated the 'we'll see you tomorrow' pickup text just after we
modified the stay to end right now, after an owner changed pickup from
26 hours from now to now." Both functions only ever checked an UPPER
bound (`moment <= now() + 24h`) with no lower bound - a moment already
in the PAST (negative time remaining) still satisfies that comparison,
so correcting a stay's pickup/drop-off time to "now" (or to anything
already past) made it instantly "due" on the very next 15-minute cron
tick, firing a reminder worded for an upcoming moment that had actually
already arrived. Fixed (migration
20261008000000_reminder_due_functions_lower_bound.sql) by adding
`moment > now()` as a lower bound to both functions - "due" now
correctly means "coming up within the next 24 hours," not "anywhere at
or before 24 hours from now, including the entire past." Since these
are plain SQL functions with no JS-level logic of their own, there's no
way to unit-test the real migration directly; the regression coverage
instead lives in send-reminders/send-pickup-reminders' own Deno test
mocks (which deliberately replicate the real function's comparison), so
a future change to either SQL function should be checked against
whether these mocks still match before trusting the tests.

## Tech stack
- React (Create React App)
- Supabase (database + Edge Functions)
- Twilio (SMS via send-confirmation Edge Function)
- GitHub Pages hosting, at its own custom domain (bayviewboarding.com,
  Sept 23-25, 2026 - see Domain below); the old kimardenmiller.github.io/
  bayview-boarding URL still works, redirecting to the new domain
- Admin password: set as the `ADMIN_PASSWORD` Supabase secret (`supabase secrets set ADMIN_PASSWORD=...`) — never in source, checked server-side by the admin-data function
- Twilio phone: see src/settings.js PHONE (business's own public contact number)
- Twilio auth (Sept 21, 2026): every function that sends an outbound SMS (send-confirmation, send-contact, testers, feedback, receive-sms's own reply) authenticates with `TWILIO_API_KEY_SID`/`TWILIO_API_KEY_SECRET` if set, falling back to `TWILIO_ACCOUNT_SID`/`TWILIO_AUTH_TOKEN` otherwise — a restricted, independently-revocable API key is Twilio's own recommendation over the Auth Token (full, unscoped account access). Production has the API key set; the fallback exists for a genuine Twilio "Test Credentials" pair, which has no API-key equivalent - staging ended up with neither (see Staging environment below for why), so it currently has no Twilio credentials at all and its outbound sends just fail. `TWILIO_ACCOUNT_SID` is always required on whichever environment does have credentials (every request URL needs the real Account SID regardless of which credential authenticates it), and `TWILIO_AUTH_TOKEN` stays in use by receive-sms specifically for Twilio's webhook signature check, which only works with the real Auth Token — never an API key.
- Google Calendar (Sept 25, 2026, admin-data only - see Data model's stays.calendar_allday_event_id): `GOOGLE_CALENDAR_CLIENT_ID`/`GOOGLE_CALENDAR_CLIENT_SECRET`/`GOOGLE_CALENDAR_REFRESH_TOKEN`/`GOOGLE_CALENDAR_ID` Supabase secrets, production only (staging has none set, same pattern as Twilio above). A personal Gmail OAuth Client (Desktop app type) + a one-time-authorized refresh token, not a service account - Workspace-only service accounts don't work with a plain Gmail address. The OAuth consent screen is Published (moved off Testing status Sept 26, 2026 - a Testing-status app's refresh tokens expired after 7 days; publishing removes that cap, confirmed by the token response no longer including a `refresh_token_expires_in` field at all). Publishing a personal single-user app doesn't require Google's formal verification review - expect the standard "Google hasn't verified this app" warning on every future re-authorization regardless, click through via Advanced -> "Go to Bayview Boarding (unsafe)". See FIXES.txt Sept 26 (8) for the exact steps (including the "Missing domain" Authorized-domains gotcha) if this OAuth client ever needs recreating or re-authorizing again.

## Domain (Sept 23-25, 2026)
Production is served at its own custom domain, bayviewboarding.com
(registered on Namecheap), not the shared kimardenmiller.github.io
domain any more - `homepage`/`PUBLIC_URL` in package.json's `build`
script point there, so every production build's own asset URLs
(JS/CSS/meta tags, all via public/index.html's %PUBLIC_URL%) are
same-origin, not dependent on GitHub's automatic old-domain-to-new-
domain redirect. That redirect still exists and still works (so old
links/bookmarks to kimardenmiller.github.io/bayview-boarding keep
working), but production no longer relies on it for its own assets -
relying on it initially caused a real, reproducible "blank page" for
real site visitors (Sept 25, 2026) even though the redirect chain
worked fine via plain curl checks; switching PUBLIC_URL to the new
domain removed the dependency entirely rather than continuing to
diagnose why it failed in real browsers.

DNS lives at Namecheap: 4 A records at the apex (185.199.108-111.153,
GitHub Pages' standard IPs) and a CNAME for www → kimardenmiller.github.io.
public/CNAME (committed to the repo, rides along in every build/deploy
via public/) tells GitHub Pages which domain to associate with this
repo - **critical ordering note**: GitHub Pages starts 301-redirecting
the OLD github.io URL to whatever's in this file THE INSTANT it sees
it, regardless of whether DNS is actually live yet - pushing it before
DNS is ready takes production down. DNS must be confirmed resolving
(checked against independent public resolvers, not just local cache)
BEFORE this file is ever (re)introduced.

HTTPS/certificate: also required completing a SEPARATE, account-level
"Verified domains" step (github.com/settings/pages, distinct from the
repo's own Settings > Pages custom-domain setting) - a domain-takeover
security measure that isn't obviously connected to Pages certificate
issuance, but appears to gate it: the certificate stayed stuck at
`https_certificate.state: "new"` for 48+ hours despite fully correct
DNS and a repo-level remove/re-add restart, and only progressed after
this account-level TXT-record verification was completed (a GitHub
Support ticket, #4793526, was also filed around the same time - unclear
which actually unstuck it, but both are worth doing together if this
ever needs setting up again for another domain). "Enforce HTTPS" is on.

Staging moved too, but only partway (Sept 25, 2026, on request - "can
we set staging.bayviewboarding.com as our staging server?" - a true
subdomain would need a second, separate GitHub repo/Pages site of its
own, since GitHub Pages allows only one custom domain per repo; the
simpler choice made instead was a path on the SAME domain): staging is
now at bayviewboarding.com/staging/ instead of kimardenmiller.github.io/
bayview-boarding/staging/ - see Staging environment below for what
that changed (just PUBLIC_URL; the deploy target itself didn't move).
The old github.io URL still works too, via the same automatic
old-domain-to-new-domain redirect.

## Staging environment (Sept 19, 2026 - RETIRED Oct 8, 2026)
**Retired, on request**: the `staging` git branch never actually
diverged from `main` in practice (every round deployed to both in
lockstep rather than staging ever catching something before it reached
production), while real upkeep cost kept accumulating - no Twilio/
Calendar credentials, a `db push` that reliably fails against it (see
below), columns that had silently gone missing from its own bootstrap,
and it eventually auto-paused itself from inactivity with no CLI way to
resume it (only a manual dashboard action). The tester broadcast's
default message (`settings.default_broadcast_message`) now points
testers at the live site instead of `bayviewboarding.com/staging` -
deliberately keeping its "feel free to try anything, none of it
touches real client data" wording as-is per explicit instruction, even
though that line is no longer accurate on production (test bookings
now land in the real database and can trigger real SMS sends). Per the
"just stop using it" decision (not a full teardown): the `staging` git
branch, the "Boarding Staging" Supabase project (paused), `npm run
build:staging`/`deploy:staging`, and the staging-specific code below
(noindex gating, etc.) are all left in place, untouched and unused,
cheap to fully remove later if that's ever wanted - just no longer
part of the normal deploy routine. Everything below this point
describes that now-unused setup, kept for reference.

Same repo, no second codebase: a `staging` git branch (currently
identical to main - meant as the home for future DB-schema/RLS-risky
work, verified live via a staging deploy before merging to main) and a
second Supabase project ("Boarding Staging", ref uqmjudozfqlmiepnqodx,
same org/region as production) deployed to
bayviewboarding.com/staging/ (moved from kimardenmiller.github.io/
bayview-boarding/staging/ on Sept 25, 2026, once production had its own
custom domain - see Domain above for why a path rather than a true
subdomain) - a `staging/`
subfolder of the same gh-pages branch production deploys to the root of;
the deploy TARGET never changed, only PUBLIC_URL, so staging's own
asset URLs are same-origin under the new domain the same way
production's are, rather than depending on the old-to-new-domain
redirect for its own JS/CSS the way production briefly did (see
Domain's account of the blank-page bug that caused).
`npm run build:staging` overrides `PUBLIC_URL` plus
`REACT_APP_SUPABASE_URL`/`REACT_APP_SUPABASE_KEY` (read by src/
supabase.js, falling back to production's own public values when unset)
so the build talks to the staging project instead; `npm run
deploy:staging` builds then runs `gh-pages -d build --dest staging`.
Both this and the plain `deploy` script now pass `--add` - gh-pages
otherwise removes any file in the WHOLE target branch not part of the
current publish, which would make each deploy wipe the other's, now
that they share one branch (occasional manual cleanup of old content-
hashed JS/CSS files may eventually be worth doing, since `--add` means
they're never automatically removed).

Staging's schema was bootstrapped directly from every migration from
the Sept 14 dog-profiles reorg onward (skipping the stays_legacy
rename+backfill and both cron.schedule() calls, which only make sense
against real historical data / a real deployed cron target) rather than
replayed from the very first migration - the two earliest migrations in
supabase/migrations/ both assume a `stays` table that predates this
project's migration-file history (created via the Dashboard UI before
that workflow was adopted), so a from-scratch replay was never actually
possible. Practical consequence, confirmed Sept 25, 2026: `supabase db
push` while linked to staging tries to replay the ENTIRE migration
history in order (it has no record of the bootstrap skipping the first
few), and fails immediately on the first one staging never actually
ran (`relation "owners" already exists`). Applying just the one new
migration directly - `supabase db query --linked --file
supabase/migrations/<file>.sql` - works fine and is the right move here;
`db push` on staging should be expected to fail this way indefinitely,
not treated as a real error each time. A second consequence, discovered
Sept 26, 2026: the skip-the-cron-parts bootstrap missed more than just
cron.schedule() for the Sept 16 stay-reminders migration specifically -
staging never got `stays.reminder_sent_at` at all (the Sept 17
migration's own non-cron parts, billed_at/pickup_reminder_sent_at, DID
make it in fine) - a gap nothing had surfaced until send-reminders'
new due_dropoff_reminder_stay_ids() RPC (Data model's Reminder timing)
tried to reference that column and got `column "reminder_sent_at" does
not exist`. Fixed directly (`alter table public.stays add column if
not exists reminder_sent_at timestamptz;` via `db query`) rather than
worth a dedicated migration, same reasoning as the db-push workaround
above - if another such gap ever turns up, check for it the same way:
compare staging's actual columns/functions against what a migration
expects, don't assume the bootstrap was complete. Staging has no cron jobs scheduled (send-reminders/send-
pickup-reminders are deployed and manually callable, just not on a
daily schedule - testers exercise the booking flow directly) and no
Twilio credentials at all, by decision (Sept 21, 2026) rather than an
open item - Twilio retired creating new Test Credentials (existing ones
from before that console migration still work, but there's no way to
generate a fresh pair), and a Subaccount (the real alternative - its
own isolated Account SID/Auth Token) would need its own paid phone
number, since a number can't be shared across accounts. Not worth it:
the booking flow and everything else on staging works fully either way,
only the confirmation/notification texts silently don't send.

## SEO & Analytics (Sept 19, 2026)
Google Analytics 4 (gtag.js, Measurement ID G-160YK5FB7D - Kim's own
"Bayview Boarding" GA account, separate from his unrelated "Manifest"
one) is wired up in src/index.js, gated on `process.env.PUBLIC_URL`
containing "/staging" - fires only on production, so tester/staging
traffic never pollutes real analytics; staging gets a runtime-injected
`<meta name="robots" content="noindex, nofollow">` instead (same file,
same gating check), keeping it out of search results entirely. This
lives in JS rather than a static `<script>` in public/index.html
because that file is a single template shared by both the production
and staging builds, with no way to leave a tag out on its own.

**Conversion tracking** (Oct 14, 2026, on request - a weekly Google
Ads email showed clicks/impressions both down sharply, and nagged to
"add the Google tag to track conversion actions" - Ads had no signal
at all for which clicks actually led anywhere). Rather than bolt on a
second, separate Google Ads tag alongside the GA4 one already here,
`window.gtag` is now exposed globally by src/index.js (it previously
only existed as a function-scoped closure) so `trackConversion` in
App.js can fire a plain GA4 custom event - `booking_request_submitted`
at the exact point `handleSubmit` gets a successful `submit-booking`
response, `contact_form_submitted` at the exact point ContactUs's
`handleSend` gets a successful `send-contact` response - deliberately
with no event parameters at all, since name/phone/email would be PII
inside Analytics, which GA4's own policy forbids. Firing the event was
only the code half of this; the 2 dashboard-only steps were finished
Oct 16, 2026, once real traffic had made both events actually appear
in GA4 (they can't be marked before that): both starred as GA4 "key
events" (Admin > Data display > Events), then imported into Google Ads
(account 359-011-2630, already linked to this GA4 property since Sept
26, 2026 - see Tech stack) as 2 new Primary conversion actions -
`contact_form_submitted` under the "Contact" goal category,
`booking_request_submitted` under "Book appointment" - both sourced
from the GA4 property (not a second, separate Ads tag), both
"Awaiting conversions" until the next real one comes in. Conversion
tracking is now fully wired end to end.

Standard on-page SEO otherwise: a real meta description, Open Graph/
Twitter card tags, a self-referencing canonical URL (all in public/
index.html, using %PUBLIC_URL% so each build points at itself), and
public/sitemap.xml - necessarily just the one URL, since this is a
client-side SPA with no server-side routing and so no other distinct
crawlable paths exist. The link-preview image (og:image/twitter:image,
Sept 21, 2026) is the landing hero photo - public/img/hero-dog.jpg, the
single copy (App.js's own `<img>` used to import a second copy from
src/img/hero-dog.jpg, webpack-hashed on every build so it had no stable
URL a static meta tag could reference; that copy and the import are
both gone now - see the LCP fix below, which needed the exact same
stable-URL property for an unrelated reason and made the src/
duplicate pointless). Every %PUBLIC_URL%-based
URL (canonical/og:url/og:image, plus every image src that uses
process.env.PUBLIC_URL, like the About page gallery) resolves to a full
https:// URL, not a relative path - package.json's `build` script
passes an explicit absolute PUBLIC_URL for exactly this (Sept 21, 2026;
build:staging already did), since Open Graph requires absolute URLs and
a relative one isn't reliably honored by every platform. public/
robots.txt is now genuinely honored at its true location (Sept 25,
2026 - see Domain above) since the site moved to its own custom domain
(bayviewboarding.com/robots.txt is the real domain root crawlers check
by spec); before that it lived at a subpath of the shared
kimardenmiller.github.io domain and was never actually discovered by
crawlers, kept only for convention and its Sitemap: reference,
submittable to Search Console directly regardless either way. This is
a client-side-only SPA with no
server-side rendering, so a crawler that doesn't execute JS still sees
only an empty shell - true SEO here is inherently limited by that, not
something this pass changes.

**Dark color scheme** (Dec 13, 2026, on request): the site's default
look is now dark - the exact colors Kim's browser showed when it
auto-darkened the old light theme, sampled from his screenshot. Panels/
cards/inputs #1C1E1F, page background and section boxes #342A19
(dark brown), dividers #4F422B, input borders #3D3F42, headings/labels
#A3B5C5, body text #C3BFBB, secondary text #938A7E, warning boxes
#DB9A6C on #3D3007. Navy #2C3E50 stays as the header bar/primary button
fill; sage, orange and red accents are unchanged. index.css sets
`color-scheme: dark` (and index.html a matching meta tag) so browsers
don't darken it a second time and native inputs/date pickers render
dark. The light-to-dark mapping was applied per property (text vs
background vs border), since the same old hex played different roles.

**Favicon** (Sept 26, 2026, on request - "I see you came up with one,
but it does not fit dog boarding," referring to CRA's own stock React-
logo default, left untouched since the original scaffold; briefly a
house-with-a-paw-print design before Kim picked a plain paw print
instead - see FIXES.txt for both rounds). Now a paw print (one heel pad
+ 4 toes), cream on a navy rounded-square badge -
public/favicon.ico + favicon-16x16.png/favicon-32x32.png (all 3
rounded, transparent corners - a deliberate tab-icon look, since
browsers render a favicon exactly as given), and public/
apple-touch-icon.png/logo192.png/logo512.png (plain full-bleed square,
no pre-baked rounding, since iOS/Android/PWA installers apply their own
mask shape to these). index.html now has explicit `<link rel="icon">`/
`<link rel="apple-touch-icon">` tags (there were none before - browsers
were just falling back to the root /favicon.ico convention). All 6
files were generated by a small dependency-free Node script (not kept
in the repo, no rasterizer was available in this environment) that
hand-rasterizes the icon's few shapes via supersampled point-in-shape
testing and encodes straight to PNG on top of Node's built-in zlib -
see FIXES.txt for the full account if this ever needs regenerating at
a new size or with a different design.

**Mobile page speed / LCP** (Sept 30, 2026, on request - PageSpeed
Insights Mobile showed a 15.3s Largest Contentful Paint). The LCP
element was the landing page's own full-bleed hero photo, and the
15s was almost entirely a *discovery* problem, not a file-size one
(the JPEG itself is a reasonable 288KB): it used to be a webpack
`import` (`import heroDog from './img/hero-dog.jpg'`), which only gets
a real, fetchable URL once React has rendered - a browser's HTML
preload scanner can't discover an imported asset at all, so the fetch
didn't even start until the full JS bundle had downloaded, parsed, and
executed. Fixed by switching the `<img>` to a plain public/ path
(`HERO_DOG_URL` in App.js, `${process.env.PUBLIC_URL}/img/hero-dog.jpg`
- known before any JS runs at all) plus `fetchPriority="high"` on the
tag itself, and adding a matching `<link rel="preload" as="image"
fetchpriority="high">` in public/index.html so the browser starts
fetching it immediately on HTML parse, in parallel with the JS bundle,
rather than waiting for React to mount first. This also meant
src/img/hero-dog.jpg (the old webpack-imported copy, kept in sync
manually with the public/ one - see SEO & Analytics above) was no
longer needed at all and was deleted; public/img/hero-dog.jpg is now
the only copy, referenced everywhere (this image, og:image/
twitter:image, the LocalBusiness JSON-LD's image field below).

That preload fix alone took LCP from 15.3s to 7.7s (PageSpeed Mobile
score 60) - real, but still "poor" by PageSpeed's bar, so 2 more
levers (Sept 30, 2026 (2)): the hero photo itself is now 480x640 at
65% JPEG quality (143KB, down from 750x1000/288KB - resizing, not
quality alone, was what actually worked; recompressing at matching
quality with `sips`, the only image tool available in this
environment, came out LARGER than the original at every quality
setting tried) - a deliberately aggressive crop specifically because
it's a full-bleed atmospheric background image sitting behind a dark
gradient overlay (`.landing-overlay`), not a detail shot. And the
Google Fonts stylesheet (Inter + Playfair Display) switched from a
plain `<link rel="stylesheet">` (render-blocking - nothing on the
page paints, hero image included, until it's fetched, regardless of
the URL's own `display=swap` param, which only affects text behavior
once the stylesheet HAS loaded) to the standard non-blocking pattern:
`<link rel="preload" as="style">` + the real stylesheet link loaded
with `media="print" onload="this.media='all'"`, plus a `<noscript>`
fallback. `decoding="async"` on the hero `<img>` was considered and
deliberately skipped - good advice for non-critical images, but not
for the actual LCP element itself, where decoupling decode from the
render pipeline can delay the very paint being optimized for.

**Code-splitting** (Sept 30, 2026 (3), on request - PageSpeed Mobile
was still scoring 60 after the image/font fixes above, with FCP/TBT
both still elevated by a client-rendered SPA where nothing paints
until the whole JS bundle downloads/parses/mounts): the booking flow
and the admin panel - together roughly two-thirds of the app's JS, and
neither needed by a visitor who's just landed on the page - are now
`React.lazy()` + `Suspense` chunks (`src/BookingFlow.js`/
`src/AdminPanel.js`) instead of being bundled into `main.js`. Pure
logic with no React dependency (`calcCostBreakdown`, `formatDollars`,
`dogIsComplete`, etc.) moved to `src/calc.js`; the admin-configurable
fallback defaults moved to `src/defaults.js`; 2 small components used
by BOTH lazy chunks (`CostBreakdown`, `Field`) and one shared non-pure
helper that needs `supabase` (`aboutPhotoSrc`) each got their own tiny
module so neither chunk has to import the other. Result: the main
bundle dropped from 127.83 kB to 116.85 kB gzipped, with BookingFlow
(9.48 kB) and AdminPanel (5.56 kB) now separate, on-demand chunks -
verified by inspecting `build/static/js/` after a real production
build. A `LoadingFallback` (`App.js`) shows briefly on the first
"Book a Stay"/admin visit per session while its chunk downloads - a
deliberate, accepted tradeoff (the chunk is cached after, so this is a
one-time cost per visitor). This is also what surfaced the
`fetchPriority` bug above: a React console warning during the Jest run
this refactor required (crossing a `Suspense` boundary needs
`findBy`/`waitFor` in tests, not synchronous `getBy`) is what caught
it, not the refactor itself.

**A note on building this app from this specific machine**: this
repo lives inside a Dropbox "CloudStorage" (on-demand-download)
folder, whose virtual filesystem has repeatedly caused `npm ci`/
`npm test`/`npm run build` to hang indefinitely (near-zero CPU
progress, not a real computation) or silently return
truncated/corrupted file reads despite a correct-looking `ls -la` size
- unpredictable, not tied to any particular command. If a build/install
hangs here, don't just keep retrying in place: `rsync` the repo (minus
`node_modules`/`.git`/`build`) to a location OUTSIDE Dropbox (e.g. a
scratch tmp dir), `npm ci` + `npm run build`/`build:staging` there,
then copy the resulting `build/` folder back before `gh-pages -d
build`/`--dest staging`. This reliably sidesteps the stall (confirmed
Sept 30, 2026, after 4 straight in-place build attempts all hung at
the exact same early point).

`LocalBusiness` structured data (JSON-LD, Sept 23, 2026, on request) is
injected client-side (a `useEffect` in AboutContent, src/App.js) rather
than as a static `<script>` in public/index.html, for the same
one-source-of-truth reason as everything else in this section: its
`aggregateRating` (5.0 / 21 reviews) and address have to stay in sync
with what's already visibly on the About page (Google's own guideline
is that structured data must match visible content), and that's easiest
to guarantee by deriving it from the same render, not hand-duplicating
numbers into a second static block. This only works because Google
itself renders JS before reading structured data (true since ~2019); a
non-JS crawler won't see it, same limitation as the paragraph above.
`geo` uses the SAME already-fuzzed point (~300 yards off the real
address) the Location section's map already uses - never the real
address. The About section also gained a one-line tagline right under
its title ("Home-based dog boarding in San Rafael, CA, in Marin
County's...") specifically to put the primary local-search keyword
phrase in the page's actual visible text, not just in meta tags a
visitor never reads.

## Key files
- src/App.js — main app: landing page, About content, nav, Contact Us/Submit Idea, and the App() shell that lazy-loads BookingFlow/AdminPanel (see Mobile page speed's Code-splitting entry)
- src/BookingFlow.js — the booking flow (owner info through waiver/sign/confirmation), lazy-loaded
- src/AdminPanel.js — the entire admin panel, lazy-loaded (password-gated, so never needed by a first-time visitor)
- src/calc.js — pure cost/date calculation and formatting helpers (calcCostBreakdown, formatDollars, dogIsComplete, etc.), no React dependency, shared by App.js/BookingFlow.js/AdminPanel.js and directly unit-tested by App.test.js
- src/defaults.js — fallback default values (rate, vets, packing list, SMS templates) used before the `settings` fetch resolves, shared by App.js and AdminPanel.js
- src/CostBreakdown.js / src/Field.js — small shared JSX components used by both BookingFlow.js and AdminPanel.js, split into their own modules so neither lazy chunk has to import the other
- src/resizeImage.js — shrinks a photo in the browser before upload (long edge 1600px, JPEG), used by AdminPanel's About Photos upload and DogProfileFields' photo picker (Nov 3, 2026 - full-size phone photos in the About gallery used up Supabase's free-plan bandwidth and took the project offline; see FIXES.txt)
- src/aboutPhotoSrc.js — shared helper resolving an about_photos entry to a real URL, used by App.js's AboutContent and AdminPanel.js's About Photos editor
- src/settings.js — all configurable values (rates, vets, messages, packing list)
- src/waiver.js — full waiver text
- src/App.test.js — 362 passing tests (TDD), Supabase mocked via src/__mocks__/supabase.js
- src/supabase.js — creates the Supabase client from REACT_APP_SUPABASE_URL/_KEY (falling back to production's own public values) - see Staging environment above for how the staging build overrides these
- src/index.js — app entry point; also where Google Analytics loads (production only) and staging's noindex meta tag gets injected - see SEO & Analytics above
- supabase/functions/send-contact/index.ts — public Contact Us form handler: relays name/email-or-phone/message to Kim & Estee by SMS (reuses KIM_PHONE/ESTEE_PHONE). Deployed normally (no --no-verify-jwt) since it's called via the Supabase JS client like settings/lookup-client/submit-booking
- supabase/functions/feedback/index.ts — "Submit Idea": public submit (no password, also texts Kim & Estee) + admin list/status-update/delete (password) for the feedback queue
- supabase/functions/testers/index.ts — tester broadcast list: entirely admin-password-gated list/add/remove/notify (no public branch at all); notify greets each active tester by their own first name
- supabase/functions/send-pickup-reminders/index.ts — cron target (every 15 minutes, Sept 26, 2026 - see Data model's Reminder timing), the pickup-side counterpart to send-reminders: asks due_pickup_reminder_stay_ids() (RPC) which stays are coming up within the next 24 hours of their real pickup moment (strictly future - Oct 8, 2026 fixed a missing lower bound that let an already-past moment match too), texts each via send-confirmation (type "pickup"), marks pickup_reminder_sent_at. A second pass in the same run (Nov 30, 2026) does the 2-hour "almost here, text us your ETA" text: due_pickup_soon_reminder_stay_ids() (pickup within the next 2 hours), type "pickup_soon", template settings.sms_pickup_soon (admin label "Pickup Almost Here (2 hrs before)"), marks pickup_soon_reminder_sent_at; the 24-hour function's lower bound is now now()+2h (migration 20261130010000). The response is {found, sent, failed} for the 24-hour pass plus soon: {found, sent, failed}. Deployed with `--no-verify-jwt` - same care needed on redeploy as send-reminders
- public/img/about/ — the 6 numbered photos on the About page, served from the public folder (not bundled) and referenced via process.env.PUBLIC_URL since the app is hosted at a subpath
- supabase/functions/send-reminders/index.ts — cron target (pg_cron + pg_net, every 15 minutes, Sept 26, 2026 - see Data model's Reminder timing; was once daily): asks due_dropoff_reminder_stay_ids() (RPC) which stays are coming up within the next 24 hours of their real drop-off moment (strictly future - Oct 8, 2026 fixed a missing lower bound that let an already-past moment match too), fetches the current sms_reminder template + packing_list from `settings`, texts each via send-confirmation, marks reminder_sent_at. Deployed with `--no-verify-jwt`; checks its own CRON_SECRET instead (see Data model for how that secret is set up without ever being committed) - be careful to keep that flag on every redeploy (a plain `supabase functions deploy send-reminders` silently re-enables JWT verification and would break the cron, same bug class as the receive-sms incident)
- supabase/functions/settings/index.ts — public read (PUBLIC_COLUMNS) / password-gated read or write (ADMIN_COLUMNS) of day rate, minimum stay in days (Sept 24, 2026, must be positive), multi-dog discount, holiday upcharge, vet list, packing list, the About page's photo list (about_photos - Sept 21, 2026, just `{path, alt}` pairs; the actual files live in Storage, see about-photos below), the 9 SMS templates (confirmation/drop-off reminder/pickup reminder/billing/request-received/denied/payment-received/cancelled/cancellation-fee - request-received/denied added Sept 21, 2026, payment-received Sept 30, cancelled/cancellation-fee Oct 29, 2026), the 3-tier cancellation_policy (Oct 29, 2026 - hours must be positive with the first cutoff further out, fees 0-100%), the shared sms_footer, and (admin-only) the 2 manager phone numbers plus the tester broadcast's default_broadcast_message
- supabase/functions/about-photos/index.ts — manages the actual image files behind settings.about_photos (Sept 21, 2026); entirely admin-password-gated, 2 actions: upload (multipart/form-data: password, file, alt? - stores the file in the "about-photos" Storage bucket under a fresh random name, never the client's own filename, and appends {path, alt} to settings.about_photos) and delete (JSON: password, action 'delete', path - removes the file from Storage AND drops that entry from settings.about_photos in the same call). Reordering/alt-text edits for existing photos don't touch this function at all - they're just settings.about_photos array edits, saved through the settings function like everything else there
- supabase/functions/submit-booking/index.ts — handles booking submission: find-or-create owner (by phone) and each dog (by owner+name), inserts the stay (incl. waiver_snapshot, approval_status 'pending' - Sept 21, 2026) - and, for a My Stays date change (Oct 30, 2026), replaces_stay_id, accepted only with a portalToken whose session owns that original stay + stay_dogs snapshot links (service role key). Each dog's optional photoPaths (Sept 21, 2026 as photoPath; array since Sept 22, 2026, from the dog-photos function's own upload responses, one call per file) is saved to dogs.photo_paths ONLY when at least one new one is given - a returning dog's existing photo set is never silently cleared - and snapshotted onto stay_dogs.photo_paths either way (falling back to whatever's currently on the dog's profile if none came with this submission)
- supabase/functions/dog-photos/index.ts — lets an owner upload a photo of their dog during booking (Sept 21, 2026; multiple per dog since Sept 22, 2026 - this function itself is unchanged, since it already handled one file per call, the client just calls it once per selected file now); public/unauthenticated (no password - a first-time visitor has none yet), same trust boundary as submit-booking/feedback's own public writes. One action: upload (multipart/form-data: file) - stores it in the private "dog-photos" Storage bucket under a fresh random name, never the client's own filename, and returns {path}, which the client then adds to that dog's photoPaths array in the submit-booking payload. No delete action (out of scope, see FIXES.txt)
- supabase/functions/send-confirmation/index.ts — Twilio SMS function (outbound); accepts an optional message_template (the admin-edited settings text, with {placeholders} filled by fillTemplate, including {dogVerb} - "is"/"are" - {billingBreakdown} - the full cost math - and {denialReason} - Sept 21, 2026, resolves to "" when no reason was given, never a literal unfilled placeholder) + packing_list from the caller; falls back to its own hardcoded 7-message-type logic (confirmation/reminder/billing/pickup/request_received/denied/paid - the last added Sept 30, 2026) if no template is given. Every dollar placeholder ({finalCost}/{estimatedCost}) is run through formatDollars() first (whole dollars, comma-separated), and every time placeholder ({dropTime}/{pickTime}/{pickupTime}) through formatTime12h() (Oct 14, 2026 - "9:00 AM", not the raw stored "09:00"). Has its own direct DB read (service role, fetchFooterAndPhones) for sms_footer and the 2 manager phone numbers (Sept 18, 2026) - fills {primaryManagerPhone}/{secondaryManagerPhone} and appends the filled footer once to every message, and uses the same numbers as the destination for the Kim/Estee copy of every client send (notifyOwnersOfClientText). Called directly by the client at booking time (type request_received - Sept 21, 2026), and by send-reminders/send-pickup-reminders/the admin panel (confirmation on approve, denied on deny, billing, pickup) - has its own Deno test suite (index.test.ts), added Sept 16 (5)
- supabase/functions/receive-sms/index.ts — inbound SMS webhook: auto-reply + relay to Kim/Estee. Deploy with `--no-verify-jwt` (see comment at top of file) or Twilio's webhook calls silently fail
- supabase/functions/_shared/contact.ts — pure text builders + Twilio signature validator, shared by send-confirmation and receive-sms, unit-tested via `deno test`
- supabase/functions/admin-data/index.ts — server-side admin password check + every dog (profile + owner + stay history, incl. approval_status/approved_at/denied_at/denial_reason/paid_at - Sept 21, 2026) (service role key, never exposed to client). Also handles billStay (Sept 17, 2026): saves corrected check-in/out/drop/pickup/cost and marks billed_at; editStay (Sept 24, 2026, on request): the same field patch as billStay but never touches billed_at or approval_status - lets admin correct a still-pending request's details without that implying any decision was made; approveStay/denyStay (Sept 21, 2026): mark a stay approved or denied (denyStay also saves an optional trimmed denial_reason) - both patch the DB and return the refreshed dog list, the actual SMS send is always a separate client-side send-confirmation call first (App.js), same "text actually went out" ordering as billStay; cancelStay (Nov 30, 2026): cancels an approved, not-yet-billed stay with admin's own entered fee (not recomputed - the panel prefills it from the policy), cancelled_by 'admin', and deletes its 3 calendar events (removeStayFromCalendar, shared with date-change retirement) - 409 if the stay is no longer approved/unbilled; the "Stay Cancelled" text is sent client-side first; markPaid (Sept 21, 2026): just sets paid_at (a thank-you/review-request text was added Sept 30, 2026, but it's sent client-side FIRST via send-confirmation type "paid", same ordering as billStay/approveStay/denyStay - this action itself still only ever touches paid_at). approveStay also creates 3 Google Calendar events for the stay - an all-day block + a 30-min drop-off event + a 30-min pickup event (Sept 25, 2026, best-effort, see syncStayCalendarEvent + Data model's stays.calendar_allday_event_id), and billStay/editStay update those same 3 events in place whenever they touch a date/time field (each synced independently - a stay missing one or two of the 3 only gets those touched/created, never a duplicate of one that already exists). If an update (PATCH) comes back 404/410 - the event was deleted directly in Google Calendar, not through this app - syncStayCalendarEvent recreates it fresh and overwrites the stale id (Sept 26, 2026, on request, after "does not seem to be working" turned out to mean a stay's events could get stuck permanently un-fixable once every column already had *some* id on file, correct or not); any other update failure (an outage, bad credentials) is left alone rather than risking a duplicate event next to one that's still very much there. Every event body (allDayEventBody/dropoffEventBody/pickupEventBody) explicitly nulls out the date-shape field it isn't using (`dateTime`/`timeZone: null` on the all-day one, `date: null` on the other two) - confirmed live Sept 26, 2026 that Google's PATCH merges into the existing start/end object rather than replacing it, so omitting the unused field (rather than nulling it) left stale values from a stay's old timed event in place and made every pre-split stay's all-day conversion fail with `400 "Invalid start time"`. Every event body also pins `status: "confirmed"` (Sept 26, 2026, confirmed live, a follow-up once the above no longer errored but one deliberately-deleted stay's event still didn't come back with nothing logged at all) - deleting an event through the Google Calendar UI doesn't purge it, it just sets `status: "cancelled"` while leaving the event fully patchable, so a PATCH that never mentions `status` silently succeeds while leaving it cancelled/invisible; pinning `status: "confirmed"` on every sync un-cancels it, not just on first create. backfillCalendarEvents (Sept 25-26, 2026, on request - "can we update the calendar with existing stays?", then "add the event as an all-day event + add a 30m event for pickup and drop", then the 404 fix above) resyncs every approved, not-yet-over stay's events - deliberately NOT scoped to "missing an event id" any more (a stay can have all 3 ids on file and still need fixing, e.g. a stale pre-split all-day id, or one deleted straight out of Google Calendar) - triggered by an admin panel button (Site Settings > "Add Existing Stays to Calendar"), safe to click any time: a stay with nothing wrong just gets a harmless no-op PATCH, and `backfilledCount` in the response only counts stays where something was actually created or recreated, not every stay merely checked. Every stay's photo_paths (if any) are also resolved to signed photoUrls (Sept 21, 2026 for one photo; array since Sept 22, 2026) before the response goes out, since the "dog-photos" bucket is private - a raw path alone isn't viewable; every distinct path across the WHOLE response is batch-signed once per fetch (1-hour TTL), and every stay always gets an explicit photoUrls array (empty when there are no photos), never left undefined
- supabase/functions/portal/index.ts — "My Stays" client portal (Oct 29, 2026): public, one function, body.action decides the branch - cancel (phase 2: recomputes the fee server-side via stay_hours_until_dropoff() + settings.cancellation_policy, 409 if it differs from the expectedFee the client was shown; persists first, then deletes the 3 calendar events via _shared/googleCalendar.ts and texts via send-confirmation type "cancelled", both best-effort), requestCode (texts a 6-digit code to a phone already in `owners`; 404 otherwise; max 5/hour/phone), verifyCode (10-minute, single-use, max 5 wrong tries; returns a random session token, 183-day expiry), stays (only the session's own owner's stays, with dogNames/dogIds/canCancel/canChangeDates, plus the owner and every dog's full current profile with signed photo URLs - phase 3), updateDog/updateOwner (phase 3: a dog's breed/DOB/spay-neuter/aggression/health/photos, the owner's email/vet; both return the refreshed stays payload), logout. Codes/tokens stored only as SHA-256 hashes in `portal_login_codes`/`portal_sessions` (RLS-locked, zero policies, same as every other table). Sends the code SMS directly via Twilio (no footer, not via send-confirmation). Deployed normally (no --no-verify-jwt)
- src/ClientPortal.js — the "My Stays" page, lazy-loaded
- src/DogProfileFields.js — a dog's profile fields + photo uploads, shared by BookingFlow's dog page and My Stays' dog editor (Oct 30, 2026)
- supabase/functions/_shared/portalSession.ts — sha256Hex + sessionOwnerId, shared by portal and submit-booking (a date change's ownership check)
- supabase/functions/lookup-client/index.ts — returning-client autofill by phone: vet + every dog on file (returns only safe fields, never aggression/health)
- supabase/migrations/ — schema history, including the Sept 14 dog-profiles reorg (owners/dogs/stays/stay_dogs) and the RLS lockdown history for the old flat `stays` table
- FIXES.txt — current fix list and backlog

## Security notes
- This is a static, client-side-only app (GitHub Pages, no server) — anything
  in the JS bundle is public. Never put secrets (passwords, API keys) directly
  in App.js/settings.js again; they must live server-side as Supabase secrets
  and be checked from an Edge Function.
- `owners`, `dogs`, `stays`, `stay_dogs`, `settings` are all RLS-locked
  with zero policies — no anon or authenticated access at all, reads and
  writes alike. Admin reads go through admin-data, returning-client
  lookup through lookup-client, booking submission through
  submit-booking, and pricing/vet-list reads and writes through
  settings — all four Edge Functions use the service role key
  server-side. Do not add a public policy on any of these tables without
  a real reason — the first four hold client PII (names, phone, email,
  signatures, health/aggression notes); `settings` isn't sensitive but
  writes still need the admin password, checked in the function.
- Twilio A2P 10DLC is APPROVED (confirmed via the API Sept 16, 2026) -
  real SMS sends now actually go through, unlike earlier in development
  when they silently failed. When testing the live site, use a
  555-01XX phone number (e.g. 415-555-0199) - that block is permanently
  reserved by NANPA across every area code for fictional/testing use and
  can never reach a real subscriber. Prefer read-only checks (Supabase
  dashboard, live settings reads) over writing test records/triggering
  test sends directly against production when diagnosing an issue; if a
  live write genuinely is necessary, clean it up immediately and verify
  the cleanup actually took.

## Current priorities (v1.5)
See FIXES.txt for the live list. As of Sept 21, 2026 (7) there's nothing
outstanding beyond that file's own standing habit (check the Submit
Idea queue). Staging was retired Oct 8, 2026 - see Staging environment
above.

## Rules
- Always run tests before committing (npm test -- --watchAll=false)
- Non-business-rule config (business name/address, the Twilio public
  number) goes in src/settings.js. Business rules an admin should be able
  to change (day rate, multi-dog discount, holiday upcharge, vet list,
  packing list, SMS templates) live in Supabase's `settings` table instead
  (see Data model) - settings.js still holds the fallback defaults for
  those, used before the fetch resolves or if it fails, but is not the
  source of truth for them. Kim/Estee's manager phone numbers now live
  in `settings` too (Sept 18, 2026), but on the ADMIN_COLUMNS-only side
  of that table's public/admin column split (see Data model) - never
  returned by a public read, unlike everything else in this bullet.
- Follow TDD — write tests before new features
- Commit messages use format: "v1.x - description"
- Once a change is live, add a Change Log entry (Dec 24, 2026, on
  request): one plain-English line per visible change in the
  `change_log` table, dated the day it shipped, written for a business
  owner rather than as a commit message. It shows at the top of Admin >
  Updates.
- At the start of any work session here, check the "Submit Idea" queue
  (admin panel > 💡 Ideas & Bugs) for open tester feedback, same habit as
  checking FIXES.txt itself (Sept 16, 2026) - it's the mechanism Kim
  built specifically so feedback doesn't need SMS/email to reach him.
  Act on anything worth doing: promote it into FIXES.txt's NEXT CHANGE
  LIST credited "Suggested by [name]" and mark that submission "On
  List" in Admin, then "Done" once it ships (or "Rejected" if decided
  against instead - Sept 18, 2026). Recurring, not a one-time task.
