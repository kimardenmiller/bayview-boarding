// Pure calculation/formatting helpers - no React, no JSX. Split out of
// App.js (Sept 30, 2026, on request - code-splitting for mobile
// PageSpeed) so both the lazy-loaded BookingFlow.js and AdminPanel.js
// chunks can import just this shared logic without pulling in the
// other's component code (or App.js's own top-level orchestration)
// along with it. Also directly unit-tested (see App.test.js's
// `describe('calcCost'...)` etc. blocks) - a plain, dependency-free
// module makes that straightforward.
import { DEFAULT_MULTI_DOG_DISCOUNT, DEFAULT_HOLIDAY_UPCHARGE, DEFAULT_MINIMUM_STAY } from './defaults';

// The vet dropdown's last choice. On the booking form, picking it opens a
// required box for the vet's name (Dec 24, 2026).
export const VET_OTHER = 'Other — see notes';

export function vetDropdownOptions(vets) {
  return ['Select a Vet', ...vets, VET_OTHER];
}

export function formatDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${m}/${d}/${y}`;
}

// Rounds to the nearest whole dollar (ties round up - same as Math.round
// for a positive amount) and adds thousands commas - no cents anywhere
// (Sept 18, 2026, on request: "drop cents on all dollar amounts,
// rounding up at .5 dollars" - previously this just added commas while
// preserving whatever decimal form the caller already had).
export function formatMoney(amount) {
  if (amount === null || amount === undefined || amount === '') return amount;
  const n = Number(amount);
  if (Number.isNaN(n)) return amount;
  return Math.round(n).toLocaleString('en-US');
}

// Always one decimal place (Sept 18, 2026, on request) - e.g. "1.5", "0.3",
// "2.0" - so a fractional day reads clearly as a fraction everywhere the
// math is shown, rather than trimming a whole day down to "2".
export function formatDays(n) {
  return n.toFixed(1);
}

// NOT `new Date().toISOString().slice(0,10)` - toISOString() is always
// UTC. In the evening Pacific time (after ~5pm PDT / 4pm PST), UTC has
// already rolled to tomorrow, so that would compute "today" as tomorrow -
// making the actual local today (and the date-picker's min) reject a
// check-in of today, and make an already-chosen near date look like it's
// "in the past" when you go back to edit it. Use local calendar fields
// instead (see isoFromLocalDate).
export function todayISO() {
  return isoFromLocalDate(new Date());
}

export function calcAge(dob) {
  if (!dob) return '';
  const today = new Date();
  const birth = new Date(dob);
  const years = today.getFullYear() - birth.getFullYear();
  const months = today.getMonth() - birth.getMonth();
  const totalMonths = years * 12 + months;
  if (totalMonths < 12) return `${totalMonths} month${totalMonths !== 1 ? 's' : ''}`;
  const y = Math.floor(totalMonths / 12);
  const m = totalMonths % 12;
  return m > 0 ? `${y} yr ${m} mo` : `${y} year${y !== 1 ? 's' : ''}`;
}

export function isoFromLocalDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDays(date, n) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

// nth weekday of a given month (weekday: 0=Sun..6=Sat, n: 1st/2nd/3rd/4th...)
export function nthWeekdayOfMonth(year, month, weekday, n) {
  const d = new Date(year, month, 1);
  let count = 0;
  while (true) {
    if (d.getDay() === weekday) {
      count++;
      if (count === n) return new Date(d);
    }
    d.setDate(d.getDate() + 1);
  }
}

export function lastWeekdayOfMonth(year, month, weekday) {
  const d = new Date(year, month + 1, 0); // last day of month
  while (d.getDay() !== weekday) d.setDate(d.getDate() - 1);
  return d;
}

// Computes every holiday-upcharge date window for a given year, as
// [startISO, endISO] pairs (inclusive). Algorithmic (not hardcoded dates)
// so it doesn't need yearly maintenance. See FIXES.txt item 7 for the list.
export function getHolidayWindows(year) {
  const windows = [];
  const single = (date) => windows.push([isoFromLocalDate(date), isoFromLocalDate(date)]);

  single(new Date(year, 0, 1));                       // New Year's Day
  single(nthWeekdayOfMonth(year, 0, 1, 3));            // MLK Day - 3rd Monday of January

  // Presidents' Day / Ski Week - the week containing the 3rd Monday of
  // February, plus the Sat-Sun weekends immediately surrounding it.
  const presidentsDay = nthWeekdayOfMonth(year, 1, 1, 3);
  windows.push([
    isoFromLocalDate(addDays(presidentsDay, -2)), // Saturday before
    isoFromLocalDate(addDays(presidentsDay, 6)),  // Sunday after
  ]);

  single(lastWeekdayOfMonth(year, 4, 1));              // Memorial Day - last Monday of May
  single(new Date(year, 6, 4));                        // July 4th
  single(nthWeekdayOfMonth(year, 8, 1, 1));            // Labor Day - 1st Monday of September

  const thanksgiving = nthWeekdayOfMonth(year, 10, 4, 4); // 4th Thursday of November
  windows.push([isoFromLocalDate(thanksgiving), isoFromLocalDate(addDays(thanksgiving, 1))]); // + day after

  windows.push([isoFromLocalDate(new Date(year, 11, 24)), isoFromLocalDate(new Date(year, 11, 25))]); // Christmas Eve + Christmas (Eve added Nov 30, 2026)
  single(new Date(year, 11, 31));                      // New Year's Eve

  return windows;
}

// Whether a given calendar night (YYYY-MM-DD) falls inside a holiday window.
export function isHolidayNight(dateISO) {
  const year = Number(dateISO.slice(0, 4));
  return getHolidayWindows(year).some(([start, end]) => dateISO >= start && dateISO <= end);
}

// numberOfDogs: additional dogs beyond the first are each charged at
// (1 - multiDogDiscount) of that day's per-dog rate, uncapped. Holiday
// nights (see getHolidayWindows) upcharge the base rate by
// holidayUpcharge before the multi-dog discount is applied, so the
// discount always tracks the actual (possibly holiday) rate. Both are
// admin-configurable (see the settings table) - the parameter defaults
// here are only a fallback for direct/pure-function callers.
//
// Billed fractionally, down to the actual fraction of a day (Sept 18,
// 2026, on request - previously rounded every partial day UP to a full
// day via Math.ceil, with a 1-day minimum even for a same-day stay of a
// few hours). A stay of exactly N whole days still bills N full days;
// anything in between bills the exact fraction (e.g. 36 hours = 1.5
// days = 1.5x the daily rate) - EXCEPT the stay is shorter than
// minimumStay, in which case it's billed as exactly minimumStay days,
// no more (Sept 24, 2026, on request from Estee via Submit Idea: "24
// hour minimum needs updating. It's now prorating for less than 24
// hour stay" - the Sept 18 change above removed a minimum entirely
// rather than actually leaving one properly in place, so a 6-hour
// same-day stay was billing at 25% of a full day's rate with nothing
// to catch it). This is deliberately a FLOOR on the total, not the old
// Sept 18 behavior of rounding every partial day up - a 30-hour stay
// still bills 1.25 days, not 2, when minimumStay is 1.
export function calcCostBreakdown(
  checkIn, checkOut, dropTime, pickupTime, rate, numberOfDogs = 1,
  multiDogDiscount = DEFAULT_MULTI_DOG_DISCOUNT, holidayUpcharge = DEFAULT_HOLIDAY_UPCHARGE,
  minimumStay = DEFAULT_MINIMUM_STAY
) {
  if (!checkIn || !checkOut || !dropTime || !pickupTime) return null;
  const drop = new Date(`${checkIn}T${dropTime}`);
  const pickup = new Date(`${checkOut}T${pickupTime}`);
  const hours = (pickup - drop) / 3600000;
  if (hours <= 0) return null;
  const nights = Math.max(hours / 24, minimumStay); // fractional number of days billed, floored at minimumStay
  // Float-safe: an exact multiple of 24h (e.g. 48.00000000000001 due to
  // DST-free millisecond math) must still count as whole days, not spill
  // a near-zero fraction into an extra billed day.
  const fullDays = Math.round(nights * 1e6) % 1e6 === 0 ? Math.round(nights) : Math.floor(nights);
  const remainder = nights - fullDays;
  const dayCount = remainder > 1e-9 ? fullDays + 1 : fullDays;
  const dogs = Math.max(1, Number(numberOfDogs) || 1);
  const perNightDogMultiplier = 1 + (dogs - 1) * (1 - multiDogDiscount);

  const [y, m, d] = checkIn.split('-').map(Number);
  let holidayNights = 0;
  let subtotal = 0;
  let holidayExtra = 0;
  for (let i = 0; i < dayCount; i++) {
    const fraction = i < fullDays ? 1 : remainder;
    const nightISO = isoFromLocalDate(new Date(y, m - 1, d + i));
    subtotal += rate * perNightDogMultiplier * fraction;
    if (isHolidayNight(nightISO)) {
      holidayNights += fraction;
      holidayExtra += rate * holidayUpcharge * perNightDogMultiplier * fraction;
    }
  }
  // Split out of subtotal (not summed separately in the loop above) so the
  // UI can show "1st dog" and "additional dogs" as their own line items -
  // exact by construction: firstDogSubtotal + additionalDogsSubtotal ===
  // subtotal, since perNightDogMultiplier is constant across every night.
  const firstDogSubtotal = rate * nights;
  const additionalDogsSubtotal = subtotal - firstDogSubtotal;
  return {
    nights, holidayNights, dogs, rate, holidayUpcharge, perNightDogMultiplier,
    firstDogSubtotal, additionalDogsSubtotal, subtotal, holidayExtra, total: subtotal + holidayExtra,
  };
}

// Same math as calcCostBreakdown, just the final total - kept as a
// separate export since most call sites only need the number.
export function calcCost(
  checkIn, checkOut, dropTime, pickupTime, rate, numberOfDogs = 1,
  multiDogDiscount = DEFAULT_MULTI_DOG_DISCOUNT, holidayUpcharge = DEFAULT_HOLIDAY_UPCHARGE,
  minimumStay = DEFAULT_MINIMUM_STAY
) {
  const breakdown = calcCostBreakdown(checkIn, checkOut, dropTime, pickupTime, rate, numberOfDogs, multiDogDiscount, holidayUpcharge, minimumStay);
  return breakdown ? breakdown.total.toFixed(2) : null;
}

// Plain-text equivalent of <CostBreakdown> (src/CostBreakdown.js) - kept
// in sync by hand (same reasoning as dogIsComplete/StepDogPage's
// getErrors: small enough that sharing a single implementation across
// JSX and plain text wasn't worth the indirection), embedded directly in
// the outbound billing SMS itself (Sept 19, 2026, on request: "text
// should show full billing math that makes up the total", not just
// admin's own on-screen display). Deliberately omits the final
// "= $total" line - the SMS states the total separately (via
// {finalCost}), which can differ from this calculated total if admin
// hand-adjusted the amount after Recalculate, and showing two
// potentially-different totals would be more confusing than showing one.
// A request's extra charges (Dec 23, 2026): [{description, perDay, days}].
export function extraChargesTotal(lines) {
  return Math.round((lines || []).reduce((sum, l) => sum + Number(l.perDay || 0) * Number(l.days || 0), 0) * 100) / 100;
}

// "+ Refrigerated food: $10/day × 4 days = $40" - one cost-breakdown line,
// on screen and in the billing text. Cents stay when there are some
// ($2.50/day), unlike formatMoney's whole dollars.
export function extraChargeLine(l) {
  const money = n => (Number.isInteger(n) ? n.toLocaleString('en-US')
    : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const days = Number(l.days || 0);
  const perDay = Number(l.perDay || 0);
  const amount = Math.round(perDay * days * 100) / 100;
  return `+ ${l.description}: $${money(perDay)}/day × ${days} day${days !== 1 ? 's' : ''} = $${money(amount)}`;
}

// Whole calendar nights from check-in to check-out, at least 1 - the
// default number of days for an extra charge.
export function stayNights(checkIn, checkOut) {
  if (!checkIn || !checkOut) return 1;
  const ms = new Date(checkOut + 'T12:00:00') - new Date(checkIn + 'T12:00:00');
  return Math.max(1, Math.round(ms / 86400000));
}

export function formatCostBreakdownText(breakdown, multiDogDiscount, extraCharges = []) {
  if (!breakdown) return '';
  const days = formatDays(breakdown.nights);
  const additionalDogs = breakdown.dogs - 1;
  const lines = [
    `$${formatMoney(breakdown.rate)}/day × ${days} day${breakdown.nights !== 1 ? 's' : ''} × 1st dog = $${formatMoney(breakdown.firstDogSubtotal)}`,
  ];
  if (additionalDogs > 0) {
    lines.push(`$${formatMoney(breakdown.rate)}/day × ${days} day${breakdown.nights !== 1 ? 's' : ''} × ${additionalDogs} additional dog${additionalDogs !== 1 ? 's' : ''} × ${100 - multiDogDiscount * 100}% (${multiDogDiscount * 100}% off each) = $${formatMoney(breakdown.additionalDogsSubtotal)}`);
  }
  if (breakdown.holidayNights > 0) {
    lines.push(`+ Holiday upcharge: ${formatDays(breakdown.holidayNights)} day${breakdown.holidayNights !== 1 ? 's' : ''} × ${breakdown.holidayUpcharge * 100}% = $${formatMoney(breakdown.holidayExtra)}`);
  }
  (extraCharges || []).forEach(l => lines.push(extraChargeLine(l)));
  return lines.join('\n');
}

export function emptyDog() {
  return {
    name: '', breed: '', dob: '', spayNeuter: '',
    aggressionHistory: '', aggressionDetail: '',
    healthConcerns: '', healthDetail: '',
    // Dec 23, 2026: other behaviors (required text, "None" if none),
    // recall yes/no (+ optional detail), eats more than kibble yes/no
    // (+ optional detail).
    behaviors: '', recall: '', recallDetail: '', eatsExtras: '', feedingDetail: '',
    // Dec 26, 2026: the intake score's answers - numbers kept as the
    // boxes' own strings until submit. The two feeding counts are only
    // asked after a Yes to "more than just kibble".
    hikeMiles: '', weightLbs: '', medicationCount: '', houseTrained: '', freshFoodCount: '', topperCount: '',
    // Any number of photos (Sept 21, 2026, multiple since Sept 22,
    // 2026), each tracking its own upload lifecycle - path (the
    // dog-photos Edge Function's Storage path once uploaded),
    // previewUrl (a local createObjectURL blob, shown immediately and
    // kept around so re-opening this dog's Edit page later in the same
    // session still shows a thumbnail - the bucket is private, so
    // there's no signed URL a booking-form visitor could re-fetch),
    // uploading, and error. Lives on the dog itself, not StepDogPage's
    // own component state, so it survives the owner navigating to a
    // different dog's page and back (StepDogPage remounts between
    // dogs). Optional, never required to advance (see dogIsComplete
    // below, deliberately unchanged).
    photos: [],
  };
}

// Same required fields as StepDogPage's own getErrors() - kept in sync by
// hand (small enough that a shared helper would need passing the whole
// errors shape back and forth for little benefit). Used by StepOwner to
// know which dogs still need attention before Continue can advance past
// the owner page at all (Sept 17, 2026 - dog editing moved off a forced
// sequential per-dog flow and onto this "Edit" list instead).
export function dogIsComplete(dog) {
  return Object.keys(dogProfileErrors(dog)).length === 0;
}

// What a stay card shows after "Aggression noted:"/"Health note:" (Dec
// 23, 2026): the owner's own text, or a plain statement that they ticked
// Yes without describing it - a bare label read like a display bug.
export function yesDetailText(detail) {
  const text = (detail || '').trim();
  return text || 'Yes, no details given.';
}

// The dog page's own per-field errors - shared by the booking form's dog
// page and My Stays' profile editor (Oct 30, 2026), so both ask for
// exactly the same answers. dogIsComplete above is the same rule as a
// yes/no.
export function dogProfileErrors(dog) {
  const e = {};
  if (!dog.name.trim()) e.name = 'Required';
  if (!dog.breed.trim()) e.breed = 'Required';
  if (!dog.dob) e.dob = 'Required';
  if (!dog.spayNeuter) e.spayNeuter = 'Required';
  if (!dog.aggressionHistory) e.aggressionHistory = 'Please select an answer';
  if (!dog.healthConcerns) e.healthConcerns = 'Please select an answer';
  // A Yes needs its description (Dec 23, 2026, on request - a blank one
  // left admin with "Aggression noted:" and nothing after it).
  if (dog.aggressionHistory === 'yes' && !(dog.aggressionDetail || '').trim()) e.aggressionDetail = 'Please describe';
  if (dog.healthConcerns === 'yes' && !(dog.healthDetail || '').trim()) e.healthDetail = 'Please describe';
  if (!(dog.behaviors || '').trim()) e.behaviors = 'Required - type "None" if there are none';
  if (!dog.recall) e.recall = 'Please select an answer';
  if (!dog.eatsExtras) e.eatsExtras = 'Please select an answer';
  // Required too since Dec 24, 2026 (on request): recall details always,
  // the feeding routine whenever the answer is Yes.
  if (!(dog.recallDetail || '').trim()) e.recallDetail = 'Required - type "N/A" if it doesn\'t apply';
  if (dog.eatsExtras === 'yes' && !(dog.feedingDetail || '').trim()) e.feedingDetail = 'Please describe';
  // The intake score's answers (Dec 26, 2026), all required. The limits
  // match the server's (supabase/functions/_shared/intakeScore.ts).
  const hike = numberAnswerError(dog.hikeMiles, { max: 100 });
  if (hike) e.hikeMiles = hike;
  const weight = numberAnswerError(dog.weightLbs, { positive: true, max: 400 });
  if (weight) e.weightLbs = weight;
  const meds = numberAnswerError(dog.medicationCount, { whole: true, max: 50 });
  if (meds) e.medicationCount = meds;
  if (!dog.houseTrained) e.houseTrained = 'Please select an answer';
  if (dog.eatsExtras === 'yes') {
    const fresh = numberAnswerError(dog.freshFoodCount, { whole: true, max: 50 });
    if (fresh) e.freshFoodCount = fresh;
    const toppers = numberAnswerError(dog.topperCount, { whole: true, max: 50 });
    if (toppers) e.topperCount = toppers;
  }
  return e;
}

// One number box's error, or null if it's fine. 0 is a valid answer
// unless `positive` (weight).
function numberAnswerError(value, { whole = false, positive = false, max = 1000 } = {}) {
  const text = String(value ?? '').trim();
  if (text === '') return positive ? 'Required' : 'Required (0 is fine)';
  const n = Number(text);
  if (!Number.isFinite(n) || n < 0 || (positive && n === 0)) return 'Please enter a number';
  if (whole && !Number.isInteger(n)) return 'Please enter a whole number';
  if (n > max) return 'That seems too high - please check it';
  return null;
}

// A dog profile as the portal function returns it -> the booking form's
// own dog shape (emptyDog). Existing photos come with a signed URL, used
// as their preview; they're already uploaded, so they just carry their
// path through to the next submission.
export function portalDogToFormDog(d) {
  return {
    ...emptyDog(),
    name: d.name || '', breed: d.breed || '', dob: d.dob || '', spayNeuter: d.spayNeuter || '',
    aggressionHistory: d.aggressionHistory || '', aggressionDetail: d.aggressionDetail || '',
    healthConcerns: d.healthConcerns || '', healthDetail: d.healthDetail || '',
    behaviors: d.behaviors || '', recall: d.recall || '', recallDetail: d.recallDetail || '',
    eatsExtras: d.eatsExtras || '', feedingDetail: d.feedingDetail || '',
    hikeMiles: d.hikeMiles || '', weightLbs: d.weightLbs || '', medicationCount: d.medicationCount || '',
    houseTrained: d.houseTrained || '', freshFoodCount: d.freshFoodCount || '', topperCount: d.topperCount || '',
    photos: (d.photos || []).map(p => ({ path: p.path, previewUrl: p.url, uploading: false, error: null })),
  };
}

// The booking form's fields, prefilled from My Stays (Oct 30, 2026): the
// owner's info plus the dogs that were on `stay` (their CURRENT profiles,
// not that stay's snapshot). A rebook leaves the dates blank; a date
// change starts from the stay's own dates/times/notes. Falls back to all
// of the owner's dogs if none of the stay's are still on file.
export function bookingFormFromPortal({ owner, dogs }, stay, { keepDates }) {
  const onStay = (dogs || []).filter(d => (stay.dogIds || []).includes(d.id));
  const chosen = onStay.length > 0 ? onStay : (dogs || []);
  return {
    ownerName: owner?.name || '',
    ownerPhone: owner?.phone || '',
    ownerEmail: owner?.email || '',
    vetName: owner?.vetName || 'Select a Vet',
    dogs: chosen.map(portalDogToFormDog),
    checkIn: keepDates ? stay.check_in || '' : '',
    checkOut: keepDates ? stay.check_out || '' : '',
    dropTime: (stay.drop_time || '').slice(0, 5),
    pickupTime: (stay.pickup_time || '').slice(0, 5),
    notes: keepDates ? stay.notes || '' : '',
  };
}

// "09:00" -> "9:00 AM" - the client-side twin of send-confirmation's own
// formatTime12h (same output a client already sees in their texts), used
// by the client portal (Oct 29, 2026). Empty in, empty out.
export function formatTime12h(time24) {
  if (!time24) return '';
  const [hStr, mStr] = time24.split(':');
  const h24 = parseInt(hStr, 10);
  return `${h24 % 12 || 12}:${mStr} ${h24 >= 12 ? 'PM' : 'AM'}`;
}

// Sorts a client's own stays (from the portal Edge Function) into the
// "My Stays" page's sections (Oct 29, 2026). An approved stay counts as
// upcoming through its check-out day (so one in progress still shows
// there), past only once check-out has gone by. today is an ISO date
// (todayISO()) - a parameter, not read inside, so this stays pure.
export function groupPortalStays(stays, today) {
  const byCheckIn = (a, b) => a.check_in.localeCompare(b.check_in);
  const approved = stays.filter(s => s.approval_status === 'approved');
  return {
    requested: stays.filter(s => s.approval_status === 'pending').sort(byCheckIn),
    upcoming: approved.filter(s => s.check_out >= today).sort(byCheckIn),
    past: approved.filter(s => s.check_out < today).sort((a, b) => byCheckIn(b, a)),
    declined: stays.filter(s => s.approval_status === 'denied').sort((a, b) => byCheckIn(b, a)),
    cancelled: stays.filter(s => s.approval_status === 'cancelled').sort((a, b) => byCheckIn(b, a)),
  };
}

// One plain-English line for the 3-tier cancellation policy (Oct 29,
// 2026), shown on the booking form and in My Stays - e.g. "Free
// cancellation more than 72 hours before drop-off · 50% fee within 72
// hours · 75% fee within 24 hours".
// What the cancellation policy would charge for cancelling right now -
// the admin panel's Cancel Stay prefill (Nov 30, 2026). Same tiers and
// rounding as the portal function's cancellationFeeFor, but hours are
// counted in the browser's own timezone (Kim/Estee's, Pacific) rather
// than in Postgres - fine for a prefill admin can overwrite anyway.
// A missing drop time counts as 9:00 AM, same fallback as the calendar.
export function policyCancellationFee(policy, checkIn, dropTime, estimatedCost, now = new Date()) {
  const drop = (dropTime || '09:00:00').slice(0, 5);
  const hoursLeft = (new Date(`${checkIn}T${drop}:00`) - now) / 3600000;
  const percent = hoursLeft > policy.lateHours ? policy.earlyFeePercent
    : hoursLeft > policy.lastMinuteHours ? policy.lateFeePercent
    : policy.lastMinuteFeePercent;
  return { percent, fee: Math.round((Number(estimatedCost) || 0) * percent) / 100 };
}

export function formatCancellationPolicy(p) {
  const early = p.earlyFeePercent > 0
    ? `${p.earlyFeePercent}% fee more than ${p.lateHours} hours before drop-off`
    : `Free cancellation more than ${p.lateHours} hours before drop-off`;
  return `${early} · ${p.lateFeePercent}% fee within ${p.lateHours} hours · ${p.lastMinuteFeePercent}% fee within ${p.lastMinuteHours} hours`;
}

// ── Statements (Dec 9, 2026) ────────────────────────────────────────────
// One text covering all of an owner's unbilled stays (Admin > Clients >
// Send Statement), plus Awaiting Payment's statement card.

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "2026-12-06" -> "Dec 6"
export function formatShortDate(iso) {
  if (!iso) return '';
  const [, m, d] = iso.split('-').map(Number);
  return `${SHORT_MONTHS[m - 1]} ${d}`;
}

function shortDateRange(checkIn, checkOut) {
  return checkIn === checkOut ? formatShortDate(checkIn) : `${formatShortDate(checkIn)} – ${formatShortDate(checkOut)}`;
}

// What a stay owes on a statement: a cancelled stay's fee, otherwise
// its saved cost.
export function statementAmount(stay) {
  return Number(stay.approval_status === 'cancelled' ? stay.cancellation_fee : stay.estimated_cost) || 0;
}

// One statement line per stay: dog names, dates, amount.
export function statementLine(stay) {
  const dogs = (stay.dogNames || []).join(' & ');
  const amount = `$${formatMoney(statementAmount(stay))}`;
  if (stay.approval_status === 'cancelled') {
    return `• ${dogs}, cancellation fee (${shortDateRange(stay.check_in, stay.check_out)} stay): ${amount}`;
  }
  if (stay.stay_type === 'daycare') {
    return `• ${dogs}, daycare ${formatShortDate(stay.check_in)}: ${amount}`;
  }
  return `• ${dogs}, ${shortDateRange(stay.check_in, stay.check_out)}: ${amount}`;
}

// { lines, total } for a set of stays, earliest check-in first. `lines`
// fills the Statement template's {billingBreakdown}.
export function buildStatement(stays) {
  const sorted = [...stays].sort((a, b) => a.check_in.localeCompare(b.check_in));
  return {
    lines: sorted.map(statementLine).join('\n'),
    total: sorted.reduce((sum, s) => sum + statementAmount(s), 0),
  };
}

// ── Daycare (Dec 9, 2026) ───────────────────────────────────────────────
// A daycare day costs its day rate for the 1st dog, plus each additional
// dog at the usual multi-dog discount. The rate is the one saved on the
// stay (day_rate), so reopening it never reprices it.
export function calcDaycareCost(dayRate, numberOfDogs, multiDogDiscount) {
  const rate = Number(dayRate) || 0;
  const dogs = Math.max(1, Number(numberOfDogs) || 1);
  const extraDogs = dogs - 1;
  const extraDogsCost = Math.round(extraDogs * rate * (1 - multiDogDiscount) * 100) / 100;
  return { rate, dogs, extraDogs, extraDogsCost, total: Math.round((rate + extraDogsCost) * 100) / 100 };
}

// The plain-text {billingBreakdown} for a daycare day's billing text,
// and the same lines on its stay card.
export function formatDaycareBreakdownText(b, multiDogDiscount) {
  if (!b) return '';
  const lines = [`Daycare: $${formatMoney(b.rate)}/day × 1st dog = $${formatMoney(b.rate)}`];
  if (b.extraDogs > 0) {
    lines.push(`$${formatMoney(b.rate)}/day × ${b.extraDogs} additional dog${b.extraDogs !== 1 ? 's' : ''} × ${100 - multiDogDiscount * 100}% (${multiDogDiscount * 100}% off each) = $${formatMoney(b.extraDogsCost)}`);
  }
  return lines.join('\n');
}

// The Dec 23, 2026 questions as admin sees them: Behaviors, Feeding and
// Recall, each {label, text, flagged}. `flagged` (shown bold) means
// behaviors other than "None", extras beyond kibble, or no reliable
// recall. A stay from before the questions existed shows "Not answered."
export function dogAnswerLines(d) {
  const detail = v => (v || '').trim();
  const answer = (yesNo, extra) => {
    const word = yesNo === 'yes' ? 'Yes' : 'No';
    return extra ? `${word} — ${extra}` : word;
  };
  const behaviors = detail(d.behaviors);
  const isNone = /^none\.?$/i.test(behaviors);
  return [
    { label: 'Behaviors', text: behaviors || 'Not answered.', flagged: !!behaviors && !isNone },
    {
      label: 'Feeding',
      text: d.eats_extras ? answer(d.eats_extras, d.eats_extras === 'yes' ? detail(d.feeding_detail) : '') : 'Not answered.',
      flagged: d.eats_extras === 'yes',
    },
    {
      label: 'Recall',
      text: d.recall ? answer(d.recall, detail(d.recall_detail)) : 'Not answered.',
      flagged: d.recall === 'no',
    },
    // The intake score's answers (Dec 26, 2026).
    ...intakeAnswerLines(d),
  ];
}

// Hike distance, Weight, Refrigerated ingredients, Toppers, Medications
// and House trained, as admin sees them. Older stays: "Not answered."
function intakeAnswerLines(d) {
  const shown = (v, format) => (v == null || v === '' ? 'Not answered.' : format(Number(v)));
  return [
    { label: 'Hike distance', text: shown(d.hike_miles, n => `${n} ${n === 1 ? 'mile' : 'miles'}`) },
    { label: 'Weight', text: shown(d.weight_lbs, n => `${n} lb`) },
    { label: 'Refrigerated ingredients', text: shown(d.fresh_food_count, String) },
    { label: 'Toppers', text: shown(d.topper_count, String) },
    { label: 'Medications', text: shown(d.medication_count, String) },
    { label: 'House trained', text: d.house_trained ? (d.house_trained === 'yes' ? 'Yes' : 'No') : 'Not answered.' },
  ].map(line => ({ ...line, flagged: false }));
}

// One line of a request card's intake score breakdown, as saved at
// submission (see supabase/functions/_shared/intakeScore.ts, where the
// point values live): "2 refrigerated ingredients: minus 30".
export function formatIntakeLine(line) {
  return `${line.label}: minus ${line.points}`;
}

// Meet-and-greet times (Dec 24, 2026, on request): each choice the owner
// actually enters must be in the future and at least 24 hours before the
// check-in date + drop-off time they're requesting. Both stay optional,
// so a choice with no date is skipped. A choice with a date but no time
// is judged at 11:59 PM that day (the latest it could be) for the 24-hour
// rule, and by its date alone for "already past". Returns one message
// (or '') per choice; the 24-hour check waits until check-in date and
// drop-off time are both filled in. Browser-local time, like the rest of
// the form.
export const MEET_GREET_TOO_LATE = 'Please choose a time at least 24 hours before your check-in.';
export const MEET_GREET_PAST = 'Please choose a time that hasn\'t already passed.';

export function meetGreetErrors(choices, checkIn, dropTime, now = new Date()) {
  const at = (date, time) => {
    const [y, m, d] = date.split('-').map(Number);
    const [hh, mm] = (time || '23:59').split(':').map(Number);
    return new Date(y, m - 1, d, hh, mm);
  };
  const checkInMoment = checkIn && dropTime ? at(checkIn, dropTime) : null;
  return (choices || []).map(c => {
    if (!c || !c.date) return '';
    const past = c.time ? at(c.date, c.time) <= now : c.date < isoFromLocalDate(now);
    if (past) return MEET_GREET_PAST;
    if (checkInMoment && checkInMoment - at(c.date, c.time) < 24 * 60 * 60 * 1000) return MEET_GREET_TOO_LATE;
    return '';
  });
}
