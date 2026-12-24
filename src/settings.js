// Bayview Boarding — Settings
// Edit this file to update rates, messages, and lists without touching app code.

export const SETTINGS = {

  // ── Pricing ───────────────────────────────────────────────────────────────
  DEFAULT_DAY_RATE: 105,         // $ per 24 hours
  // Fallback default only (Sept 24, 2026) - the real, admin-editable
  // value now lives in Supabase's `settings` table (minimum_stay
  // column), same pattern as day rate. Replaces a MIN_HOURS constant
  // that lived here but was never actually wired into calcCostBreakdown
  // (App.js) - a stay shorter than 24 hours billed at its exact
  // fractional length, with no floor at all (Suggested by Estee via
  // Submit Idea, Sept 23, 2026: "24 hour minimum needs updating. It's
  // now prorating for less than 24 hour stay").
  DEFAULT_DAYCARE_RATE: 55,      // $ per daycare day (admin-only daycare, Dec 9, 2026)
  DEFAULT_MINIMUM_STAY: 1,       // days - the shortest a stay is ever billed as
  MULTI_DOG_DISCOUNT: 0.10,      // 10% off the per-night rate for each additional dog (uncapped)
  HOLIDAY_UPCHARGE: 0.30,        // +30% on any night inside a holiday window (see calcHolidayWindows)

  // ── Business Info ─────────────────────────────────────────────────────────
  BUSINESS_NAME: 'Bayview Boarding',
  OWNERS: 'Kim & Estee',
  ADDRESS: '210 Bayview Drive, San Rafael, CA 94901',
  PHONE: '(650) 252-2433',
  APP_URL: 'https://kimardenmiller.github.io/bayview-boarding',

  // ── Packing List ──────────────────────────────────────────────────────────
  // Fallback default only (Sept 16, 2026) - the real, admin-editable value
  // now lives in Supabase's `settings` table (packing_list column), same
  // pattern as day rate/vets. This is just what's shown before that fetch
  // resolves, or if it fails.
  PACKING_LIST: [
    'Food',
    'Leash & doggy bags',
    'Bed & favorite blanket',
    'Favorite treats',
    'Favorite toys',
    'Favorite food bowl (we provide a water bowl)',
    'Written special instructions including vet name, address, and phone',
  ],

  // ── SMS Message Templates ─────────────────────────────────────────────────
  // Fallback defaults only (Sept 16, 2026) - the real, admin-editable
  // values now live in Supabase's `settings` table (sms_confirmation/
  // sms_reminder/sms_billing/sms_pickup_reminder/sms_footer columns).
  // App.js fetches them and passes the resolved template to
  // send-confirmation as message_template; this file is just what's used
  // before that fetch resolves, or if it fails - no more hand-syncing two
  // copies.
  //
  // Variables: {firstName}, {dogName}, {dogVerb} ("is"/"are", agreeing with
  //            {dogName} - a shared multi-dog stay's dogName is "Don & Bob"),
  //            {dropDate}, {dropTime}, {pickDate}, {pickTime},
  //            {estimatedCost}, {finalCost} (both already formatted as
  //            whole dollars with commas - a bare $ prefix is baked into
  //            the template text itself, not part of the placeholder),
  //            {billingBreakdown} (the full line-item math behind
  //            {finalCost}, already formatted as its own multi-line block
  //            - see formatCostBreakdownText in App.js), {packingList}
  //            (already formatted as one "• item" bullet per line),
  //            {primaryManagerPhone}, {secondaryManagerPhone} (renamed
  //            from {kimPhone}/{esteePhone} Sept 18, 2026), {denialReason}
  //            (the denied template only - Sept 21, 2026, see above)
  //
  // None of the 4 templates below end with "Reply STOP to opt out..."
  // any more (Sept 18, 2026) - that's now SMS_FOOTER, a single shared
  // block send-confirmation appends once to every outbound message
  // itself, so it can't drift out of sync across 4 separate copies the
  // way it already had once. {primaryManagerPhone}/{secondaryManagerPhone}
  // are placeholders, not real numbers — the actual values live in the
  // `settings` table's primary_manager_phone/secondary_manager_phone
  // columns, admin-only readable (see settings/index.ts) - never in this
  // file, which ships in the public client JS bundle.

  SMS_CONFIRMATION: `Hi {firstName}! {dogName}'s stay at Bayview Boarding is confirmed. Drop-off: {dropDate} at {dropTime}. Pick-up: {pickDate} at {pickTime}. Estimated cost: ${'{estimatedCost}'}.{extraChargesNote} Please make sure {dogName} is current on flea and tick prevention. Ticks are heavy on our trails during the rainy season. A tick collar can be a helpful extra layer, and your vet can recommend one. — Kim & Estee`,

  SMS_REMINDER: `Hi {firstName}! Just a reminder that {dogName}'s stay at Bayview Boarding starts tomorrow at {dropTime}. Here's what to bring:\n{packingList}\nPlease make sure {dogName} is current on flea and tick prevention. Ticks are heavy on our trails during the rainy season. A tick collar can be a helpful extra layer, and your vet can recommend one.\nSee you then! — Kim & Estee`,

  // "Please leave us a review" (Sept 26, 2026, on request, once the
  // Google Business Profile existed) links straight to Google's own
  // review-form short link - the same one already on the About page
  // (GOOGLE_REVIEW_URL in App.js) - not a {placeholder}, since it's a
  // fixed URL that never varies per stay.
  SMS_BILLING: `Hi {firstName}! Thank you for visiting Bayview Boarding with {dogName}. Here's your billing detail:\n{billingBreakdown}\nTotal: ${'{finalCost}'}\n\nThanks for choosing Bayview Boarding!\n\nYou can make payment on Venmo @Kim-Miller or Zelle @(650) 302-0731. Please leave us a review: https://g.page/r/CX9YK-LEWX_nEAI/review\n\n— Kim & Estee`,

  SMS_PICKUP_REMINDER: `It's been wonderful having {dogName}! We have you down for pick up at {pickupDate} {pickupTime}. Please let us know in our shared group text thread if anything has changed. Otherwise, we'll see you tomorrow at {pickupTime}. — Kim & Estee`,

  // 2 hours before pickup (Nov 30, 2026) - the "shared group thread
  // mentioned below" is the footer's group-text line.
  SMS_PICKUP_SOON: `Hi {firstName}! {dogName}'s pickup time ({pickupTime}) is almost here. When you're en route, please text us on the shared group thread mentioned below with your ETA! 😊 — Kim & Estee`,

  // Sent immediately at submission now (Sept 21, 2026) - a booking is a
  // REQUEST until admin approves it; SMS_CONFIRMATION above now only
  // goes out once that happens (see App.js's approveRequest).
  SMS_REQUEST_RECEIVED: `Hi {firstName}! We've received your booking request for {dogName} - {dropDate} to {pickDate}. We'll review it and confirm within 24 hours. Estimated cost: ${'{estimatedCost}'}.`,

  // Sent if admin declines a request instead (Sept 21, 2026). {denialReason}
  // is admin's own optional typed-in reason, already formatted as " Reason:
  // ...." (or blank) by send-confirmation - never a raw/empty placeholder.
  SMS_DENIED: `Hi {firstName}! Unfortunately we're unable to accept your booking request for {dogName} ({dropDate} - {pickDate}).{denialReason} Please feel free to reach out with any questions.`,

  // Sent when admin marks a stay Paid (Sept 30, 2026, on request) - the
  // same fixed Google review short link sms_billing already uses, not a
  // {placeholder} (it never varies per stay).
  SMS_PAID: `Hi {firstName}! We received your payment. Thank you!\n\nIf you have not done so already, please leave us a review: https://g.page/r/CX9YK-LEWX_nEAI/review\n\nThanks for choosing Bayview Boarding, and we'll see you next time!\n\n— Kim & Estee`,

  // Client portal cancellation (Oct 29, 2026) - sent when a client cancels
  // from My Stays ({cancellationFeeNote} disappears for a free one), and
  // when admin bills a cancellation fee. Same defaults as the migration.
  SMS_CANCELLED: `Hi {firstName}! Your stay for {dogName} ({dropDate} - {pickDate}) has been cancelled.{cancellationFeeNote}\n— Kim & Estee`,
  SMS_CANCELLATION_FEE: `Hi {firstName}! Here's the cancellation fee for {dogName}'s stay ({dropDate} - {pickDate}), per our cancellation policy:\n{billingBreakdown}\nTotal: \${finalCost}\n\nYou can make payment on Venmo @Kim-Miller or Zelle @(650) 302-0731.\n\n— Kim & Estee`,

  // One text for all of an owner's unbilled stays (Dec 9, 2026), sent
  // from the client's page in Admin > Clients. The payment line is the
  // Billing template's own. Same default as the migration.
  // A request's extra charges (Dec 23, 2026) - the request card's Resend
  // Confirmation. Admin-only, like the Statement.
  SMS_EXTRA_CHARGES: `Hi {firstName}! Before we confirm {dogName}'s stay ({dropDate} to {pickDate}), here are the extra charges for the feeding you described:\n{extraCharges}\nUpdated estimated total: \${estimatedCost}.\nPlease reply in our group text with Kim & Estee to confirm. — Kim & Estee`,
  SMS_STATEMENT: `Hi {firstName}! Thank you for visiting Bayview Boarding. Here is your statement for all stays not yet billed:\n{billingBreakdown}\nTotal: \${finalCost}\nYou can make payment on Venmo @Kim-Miller or Zelle @(650) 302-0731. Please leave us a review: https://g.page/r/CX9YK-LEWX_nEAI/review\n— Kim & Estee`,

  // Billing text for an admin-booked daycare day (Dec 9, 2026). Same
  // payment line as the Billing template. Same default as the migration.
  SMS_DAYCARE_BILLING: `Hi {firstName}! Thank you for bringing {dogName} to daycare at Bayview Boarding on {dropDate}. Here's your billing detail:\n{billingBreakdown}\nTotal: \${finalCost}\nYou can make payment on Venmo @Kim-Miller or Zelle @(650) 302-0731. Please leave us a review: https://g.page/r/CX9YK-LEWX_nEAI/review\n— Kim & Estee`,

  // Exactly 3 tiers by hours left before drop-off (see calc.js's
  // formatCancellationPolicy) - admin-editable, this is the fallback.
  CANCELLATION_POLICY: { lateHours: 72, lastMinuteHours: 24, earlyFeePercent: 0, lateFeePercent: 50, lastMinuteFeePercent: 75 },

  // Appended once, server-side, to the end of every outbound client SMS
  // (Sept 18, 2026 - "Text Message Footer") - not stored per-template.
  SMS_FOOTER: `Reply STOP to opt out. Replies to this number aren't monitored. For questions, please group-text Kim {primaryManagerPhone} & Estee {secondaryManagerPhone}.`,

  // ── Vet Dropdown ──────────────────────────────────────────────────────────
  SAN_RAFAEL_VETS: [
    'Select a Vet',
    'Marin Pet Hospital — (415) 479-8387',
    'VCA Marin Animal Hospital — (415) 454-5225',
    'Bel Marin Animal Hospital — (415) 883-1700',
    'Lucas Valley Animal Hospital — (415) 472-4552',
    'Northgate Animal Hospital — (415) 472-1000',
    'San Rafael Animal Hospital — (415) 456-1411',
    'Canal Animal Hospital — (415) 455-9855',
    'Marin Humane Veterinary Services — (415) 506-6225',
    'Other — see notes',
  ],
};
