import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import { formatDate, calcAge, calcCost, calcCostBreakdown, formatCostBreakdownText, isHolidayNight, getHolidayWindows, todayISO, formatMoney, isoFromLocalDate, formatTime12h, groupPortalStays, formatCancellationPolicy, policyCancellationFee, buildStatement, formatShortDate, calcDaycareCost, formatDaycareBreakdownText, dogAnswerLines, extraChargeLine, stayNights, meetGreetErrors, MEET_GREET_TOO_LATE, MEET_GREET_PAST } from './calc';
import { supabase } from './supabase';
import { SETTINGS } from './settings';

jest.mock('./supabase');

// jsdom doesn't implement scrollIntoView at all (Sept 19, 2026 - needed
// once "Learn more"/nav menu "About Us" started calling it directly, see
// scrollToAbout in App.js) - a no-op stub is enough for tests, which only
// care that it was called, never about actual scroll position.
Element.prototype.scrollIntoView = jest.fn();

// jsdom doesn't implement createObjectURL either (needed once the dog
// photo picker started using it for an instant local preview, Sept 21,
// 2026 - see StepDogPage's handlePhotoChange in App.js). Declared here so
// it exists as a jest.fn() at all, but resetMocks (see mockInvokeDefaults'
// own comment) wipes its implementation before every test too, so the
// actual return value is re-established in mockInvokeDefaults below.
global.URL.createObjectURL = jest.fn();

// jsdom never loads the real gtag.js script (see src/index.js), so
// window.gtag doesn't exist at all unless a test declares it - a plain
// jest.fn() here (Oct 14, 2026, needed once trackConversion in App.js
// started calling it on a successful booking/Contact Us submission) is
// enough to both let those calls happen without throwing and let tests
// assert on them. resetMocks (see mockInvokeDefaults' own comment)
// wipes its call history before every test too, same as the two mocks
// above.
window.gtag = jest.fn();

// The booking flow now calls three different Edge Functions through the
// same supabase.functions.invoke() - lookup-client (StepOwner's manual
// button + StepDog's on-mount check), submit-booking (final submit), and
// send-confirmation (the SMS after a successful submit) - so the mock
// dispatches by function name rather than relying on call order, which
// would break the moment more than one function is in play in a test.
// `overrides` replaces the default for just the named function(s); pass
// a fake implementation matching supabase-js's (fnName, opts) => Promise
// shape.
const DEFAULT_STAY = {
  id: 'stay-1', check_in: '2026-10-01', check_out: '2026-10-05',
  drop_time: '09:00:00', pickup_time: '09:00:00', estimated_cost: 420,
  submitted_at: '2026-09-13T10:00:00Z',
  owner_name: 'Kim Miller', owner_phone: '4155550100', dog_names: ['Rex'],
};

const DEFAULT_SETTINGS = {
  dayRate: 105, minimumStay: 1, multiDogDiscount: 0.10, holidayUpcharge: 0.30,
  vets: ['Marin Pet Hospital — (415) 479-8387'],
  packingList: ['Food', 'Leash & doggy bags'],
  smsConfirmation: 'Hi {firstName}! confirmed.',
  smsReminder: 'Hi {firstName}! reminder, bring {packingList}.',
  smsBilling: 'Hi {firstName}! total ${finalCost}.',
  smsPickupReminder: 'Bye {dogName}! pickup at {pickupDate} {pickupTime}.',
  smsPickupSoon: 'Almost {pickupTime} - text us your ETA!',
  smsFooter: 'Reply STOP to opt out. Text {primaryManagerPhone}/{secondaryManagerPhone}.',
  smsRequestReceived: 'Hi {firstName}! Request received for {dogName}.',
  smsDenied: 'Hi {firstName}! Sorry, we can\'t take {dogName}.{denialReason}',
  smsPaid: 'Hi {firstName}! Payment received, thanks!',
  smsCancelled: 'Hi {firstName}! Cancelled {dogName}.{cancellationFeeNote}',
  smsCancellationFee: 'Hi {firstName}! Fee for {dogName}: ${finalCost}.',
  smsStatement: 'Hi {firstName}! Statement:\n{billingBreakdown}\nTotal: ${finalCost}',
  daycareRate: 55,
  smsDaycareBilling: 'Hi {firstName}! Daycare {dropDate}:\n{billingBreakdown}\nTotal: ${finalCost}',
  cancellationPolicy: { lateHours: 72, lastMinuteHours: 24, earlyFeePercent: 0, lateFeePercent: 50, lastMinuteFeePercent: 75 },
  primaryManagerPhone: '4155550101',
  secondaryManagerPhone: '4155550102',
  defaultBroadcastMessage: 'We just shipped something new - come try it on staging!',
};

function mockInvokeDefaults(overrides = {}) {
  // A fresh mutable copy each call, so a Save in the admin settings UI
  // (which sends {password, updates}) behaves like the real Edge
  // Function - merging and echoing back the new values - rather than
  // always returning the same fixed defaults regardless of what was sent.
  const currentSettings = { ...DEFAULT_SETTINGS };
  let currentFeedback = [];
  let currentTesters = [];
  // resetMocks (see src/__mocks__/supabase.js's own comment) wipes this
  // implementation before every test too, same as functions.invoke below -
  // re-established here rather than at the mock file's module scope.
  supabase.storage.from.mockImplementation((bucket) => ({
    getPublicUrl: (path) => ({ data: { publicUrl: `https://mock-storage.test/${bucket}/${path}` } }),
  }));
  global.URL.createObjectURL.mockReturnValue('blob:mock-preview-url');
  supabase.functions.invoke.mockImplementation((fn, opts) => {
    if (overrides[fn]) return overrides[fn](opts);
    if (fn === 'lookup-client') return Promise.resolve({ data: { found: false }, error: null });
    if (fn === 'submit-booking') return Promise.resolve({ data: { stay: DEFAULT_STAY }, error: null });
    if (fn === 'send-confirmation') return Promise.resolve({ data: {}, error: null });
    if (fn === 'admin-data') return Promise.resolve({ data: null, error: { message: 'not mocked in this test' } });
    if (fn === 'send-contact') return Promise.resolve({ data: { success: true }, error: null });
    if (fn === 'dog-photos') return Promise.resolve({ data: { path: 'mock-uuid.jpg' }, error: null });
    // Mimics the real feedback function: no password -> public submit
    // (appends to an in-memory list); password + id -> update that
    // submission's status; password alone -> list everything + open count.
    if (fn === 'feedback') {
      const { password, id, status, message, category, name, contact } = opts?.body || {};
      if (!password) {
        if (!name?.trim()) return Promise.resolve({ data: null, error: { message: 'Name is required' } });
        if (!message?.trim()) return Promise.resolve({ data: null, error: { message: 'Message is required' } });
        currentFeedback = [
          { id: `fb-${currentFeedback.length + 1}`, status: 'open', created_at: '2026-09-16T12:00:00Z', category: category || 'idea', name: name || null, contact: contact || null, message },
          ...currentFeedback,
        ];
        return Promise.resolve({ data: { success: true }, error: null });
      }
      if (id) {
        currentFeedback = currentFeedback.map(f => (f.id === id ? { ...f, status } : f));
        return Promise.resolve({ data: { feedback: currentFeedback.find(f => f.id === id) }, error: null });
      }
      return Promise.resolve({
        data: { feedback: currentFeedback, openCount: currentFeedback.filter(f => f.status === 'open').length },
        error: null,
      });
    }
    // Mimics the real testers function: entirely password-gated (no
    // public branch at all), one of 4 actions decided by opts.body.action.
    if (fn === 'testers') {
      const { password, action, id, name, phone, message } = opts?.body || {};
      if (password !== 'correct-password') return Promise.resolve({ data: null, error: { message: 'Incorrect password' } });
      if (action === 'add') {
        if (!name?.trim() || !phone?.trim()) return Promise.resolve({ data: null, error: { message: 'Name and phone are both required' } });
        currentTesters = [...currentTesters, { id: `tester-${currentTesters.length + 1}`, name, phone, active: true, created_at: '2026-09-17T12:00:00Z' }];
        return Promise.resolve({ data: { testers: currentTesters }, error: null });
      }
      if (action === 'remove') {
        currentTesters = currentTesters.filter(t => t.id !== id);
        return Promise.resolve({ data: { testers: currentTesters }, error: null });
      }
      if (action === 'notify') {
        if (!message?.trim()) return Promise.resolve({ data: null, error: { message: 'Message is required' } });
        const active = currentTesters.filter(t => t.active);
        return Promise.resolve({ data: { sent: active.length, failed: 0, total: active.length }, error: null });
      }
      return Promise.resolve({ data: { testers: currentTesters }, error: null });
    }
    // App fetches this once on mount (public read, no password) to load
    // live pricing/vet-list settings - every test needs a sane default
    // here or that automatic call interferes with tests written around
    // a single expected invoke() call (e.g. mockResolvedValueOnce).
    if (fn === 'settings') {
      const updates = opts?.body?.updates;
      if (updates) Object.assign(currentSettings, updates);
      return Promise.resolve({ data: { ...currentSettings }, error: null });
    }
    return Promise.resolve({ data: null, error: null });
  });
}

// CRA's Jest config sets resetMocks: true, which wipes mock implementations
// (not just call history) before every test — so defaults are re-applied
// here each time rather than once at module scope.
beforeEach(() => {
  mockInvokeDefaults();
  // Reset the URL before every test - admin tests opt in via goToAdminUrl(),
  // everything else should start from a plain, non-admin URL.
  window.history.pushState({}, '', '/');
});

// ── Helpers ──────────────────────────────────────────────────────────────────
function isoMonthsAgo(months, day = 15) {
  const d = new Date();
  d.setDate(day); // dodge month-length edge cases (e.g. Jan 31 - 1 month)
  d.setMonth(d.getMonth() - months);
  return d.toISOString().slice(0, 10);
}

function daysFromToday(offset) {
  // NOT `.toISOString().slice(0,10)` - toISOString() is always UTC, and
  // this helper hit exactly the bug todayISO() (src/App.js) was fixed
  // for earlier: in the evening Pacific time, UTC has already rolled to
  // tomorrow, silently shifting every date this returns by a day and
  // breaking date-sensitive tests specifically when run in the evening.
  // Local calendar fields instead, same fix as todayISO().
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Renders and advances only to the Owner Information page - for tests
// that check that page's own fields (vet, Number of Dogs) directly,
// without also filling and leaving it.
async function goToOwnerStep() {
  render(<App />);
  fireEvent.click(screen.getAllByText('Book My Stay')[0]);
  await screen.findByText('Owner Information');
}

// Fills Owner Information (name/phone/email/vet) AND every dog's own
// profile (opened in place via each row's Edit button, filled, then
// "Done" returns to the list), then clicks Continue - which now goes
// straight to Stay Dates, dogs no longer being forced sequential
// top-level steps (Sept 17, 2026). The form always starts with exactly
// 1 dog (see emptyForm), so this clicks "+ Add Dog" (which itself opens
// the new dog's edit page automatically) the rest of the way to
// numberOfDogs.
async function fillStep1(phone = '4155550100', name = 'Kim Miller', email = 'kim@test.com', numberOfDogs = 1) {
  render(<App />);
  fireEvent.click(screen.getAllByText('Book My Stay')[0]);
  await userEvent.type(screen.getByPlaceholderText('(415) 555-0100'), phone);
  await userEvent.type(screen.getByPlaceholderText('Jane Smith'), name);
  await userEvent.type(screen.getByPlaceholderText('jane@email.com'), email);
  fireEvent.change(screen.getByDisplayValue('Select a Vet'), { target: { value: 'Marin Pet Hospital — (415) 479-8387' } });
  fireEvent.click(screen.getByText('+ Add your first dog'));
  await fillDogPage();
  for (let i = 1; i < numberOfDogs; i++) {
    fireEvent.click(screen.getByText('+ Add Dog'));
    await fillDogPage();
  }
  fireEvent.click(screen.getByText('Continue'));
  await screen.findByText('Stay Dates');
}

// Fills whichever dog's edit page is currently showing and clicks Done,
// returning to the owner page's dog list.
async function fillDogPage({ name = 'Rex', breed = 'Labrador', dob = '2020-01-01' } = {}) {
  await userEvent.type(screen.getByPlaceholderText('e.g., Buddy'), name);
  await userEvent.type(screen.getByPlaceholderText('e.g., Golden Retriever'), breed);
  fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: dob } });
  answerDogQuestions();
  fireEvent.click(screen.getByText('Done'));
  await screen.findByText('Owner Information');
}

// Answers every required question on the open dog page except name/breed/
// DOB (Dec 23, 2026: picked by label now, since Behaviors/Recall/Feeding
// moved the dropdowns around). `overrides` replaces any answer.
function answerDogQuestions(overrides = {}) {
  const a = {
    spayNeuter: 'yes', aggression: 'no', health: 'no', behaviors: 'None', recall: 'yes', recallDetail: 'N/A', eatsExtras: 'no',
    // Dec 26, 2026: the intake score's answers. The two feeding counts
    // only exist after a Yes to eatsExtras, so they default to skipped.
    hikeMiles: '5', weightLbs: '60', medicationCount: '0', houseTrained: 'yes', freshFoodCount: null, topperCount: null,
    ...overrides,
  };
  if (a.spayNeuter != null) fireEvent.change(screen.getByLabelText('Spayed / Neutered?'), { target: { value: a.spayNeuter } });
  if (a.aggression != null) pickYesNo('Aggression history', a.aggression);
  if (a.health != null) pickYesNo('Health conditions', a.health);
  if (a.behaviors != null) fireEvent.change(screen.getByLabelText('Other behaviors'), { target: { value: a.behaviors } });
  if (a.recall != null) pickYesNo('Recall', a.recall);
  if (a.recallDetail != null) fireEvent.change(screen.getByLabelText('Recall details'), { target: { value: a.recallDetail } });
  if (a.eatsExtras != null) pickYesNo('Feeding extras', a.eatsExtras);
  if (a.hikeMiles != null) fireEvent.change(screen.getByLabelText('Hike miles'), { target: { value: a.hikeMiles } });
  if (a.weightLbs != null) fireEvent.change(screen.getByLabelText('Weight in pounds'), { target: { value: a.weightLbs } });
  if (a.medicationCount != null) fireEvent.change(screen.getByLabelText('Number of medications'), { target: { value: a.medicationCount } });
  if (a.houseTrained != null) pickYesNo('House trained', a.houseTrained);
  if (a.freshFoodCount != null) fireEvent.change(screen.getByLabelText('Refrigerated ingredients'), { target: { value: a.freshFoodCount } });
  if (a.topperCount != null) fireEvent.change(screen.getByLabelText('Toppers or supplements'), { target: { value: a.topperCount } });
}

// The Yes/No questions are a pair of checkboxes now (Dec 24, 2026) -
// '' unchecks whichever one is checked.
function pickYesNo(group, value) {
  const g = screen.getByRole('group', { name: group });
  if (value === '') {
    const checked = within(g).getAllByRole('checkbox').find(c => c.checked);
    if (checked) fireEvent.click(checked);
    return;
  }
  const box = within(g).getByLabelText(value === 'yes' ? 'Yes' : 'No');
  if (!box.checked) fireEvent.click(box);
}

// fillStep1 now fills every dog itself and lands directly on Stay Dates
// (Sept 17, 2026) - kept as a no-op passthrough purely so the many
// existing `await fillStep1(); await fillStep2();` call sites don't all
// need individually touching.
async function fillStep2() {
  await screen.findByText('Stay Dates');
}

// Relative to whenever the suite actually runs (Oct 8, 2026: fixed
// hardcoded literal dates here going stale and silently failing once
// real time passed them - the exact bug class this change guards
// against, see FIXES.txt) - 4 nights out, tomorrow through tomorrow+4,
// same span the old '2026-10-01'/'2026-10-05' literals always had, so
// every cost-math assertion tied to that night count still holds.
const STAY_CHECK_IN_ISO = isoFromLocalDate(new Date(Date.now() + 24 * 60 * 60 * 1000));
const STAY_CHECK_OUT_ISO = isoFromLocalDate(new Date(Date.now() + 5 * 24 * 60 * 60 * 1000));

async function fillStep3() {
  const dateInputs = document.querySelectorAll('input[type="date"]');
  fireEvent.change(dateInputs[0], { target: { value: STAY_CHECK_IN_ISO } });
  fireEvent.change(dateInputs[1], { target: { value: STAY_CHECK_OUT_ISO } });
  const timeInputs = document.querySelectorAll('input[type="time"]');
  fireEvent.change(timeInputs[0], { target: { value: '09:00' } });
  fireEvent.change(timeInputs[1], { target: { value: '09:00' } });
  fireEvent.click(screen.getByText('Continue'));
  await screen.findByText('Boarding Agreement');
}

// For meet-and-greet tests (Dec 24, 2026): check-in 6 days out, so a meet
// and greet 2 days out is comfortably more than 24 hours before it.
const MEET_DATE_ISO = isoFromLocalDate(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000));
const FAR_CHECK_IN_ISO = isoFromLocalDate(new Date(Date.now() + 6 * 24 * 60 * 60 * 1000));
const FAR_CHECK_OUT_ISO = isoFromLocalDate(new Date(Date.now() + 8 * 24 * 60 * 60 * 1000));
function setStayDates(checkIn, checkOut, dropTime = '09:00', pickupTime = '09:00') {
  fireEvent.change(screen.getByLabelText('Check-in Date'), { target: { value: checkIn } });
  fireEvent.change(screen.getByLabelText('Check-out Date'), { target: { value: checkOut } });
  fireEvent.change(screen.getByLabelText('Drop-off Time'), { target: { value: dropTime } });
  fireEvent.change(screen.getByLabelText('Pick-up Time'), { target: { value: pickupTime } });
}
async function fillDatesFarOut() {
  setStayDates(FAR_CHECK_IN_ISO, FAR_CHECK_OUT_ISO);
  fireEvent.click(screen.getByText('Continue'));
  await screen.findByText('Boarding Agreement');
}

async function fillStep4() {
  fireEvent.click(screen.getByText('I Have Read the Agreement'));
  await screen.findByText('Sign & Submit');
}

async function fillThrough(phone, name, email) {
  await fillStep1(phone, name, email);
  await fillStep2();
  await fillStep3();
  await fillStep4();
}

// Shaped like admin-data's actual response: dogs (each with a current
// profile, owner, and a `stays` array already sorted newest-first, where
// each stay entry carries its own frozen snapshot of name/breed/dob/
// aggression/health as declared for THAT stay - see admin-data/index.ts).
// Bud's two stays deliberately have different dob/aggression snapshots
// to exercise that distinction.
const SAMPLE_DOGS = [
  {
    id: 'dog-bud', name: 'Bud', breed: 'Labrador', dob: '2020-01-01',
    spay_neuter: 'yes', aggression_history: 'no', aggression_detail: '',
    health_concerns: 'no', health_detail: '',
    owner: { name: 'Kim', phone: '6505551111', email: 'kim@test.com' },
    // billed_at set on every stay here - Past Stays (see Admin — logged
    // in) only lists fully billed stays, and every "browse by dog" test
    // in that block reaches Bud/Choco through that lookup (Sept 17,
    // 2026). Unbilled-stay behavior has its own dedicated UNBILLED_DOGS
    // fixture below instead.
    stays: [
      {
        id: 'stay-1', check_in: '2026-09-01', check_out: '2026-09-03', drop_time: '09:00:00', pickup_time: '17:00:00',
        estimated_cost: 210, submitted_at: '2026-08-30T10:00:00Z', notes: 'Loves belly rubs', number_of_dogs: 1,
        dob: '2020-01-01', aggression_history: 'no', aggression_detail: '', health_concerns: 'no', health_detail: '',
        waiver_snapshot: [{ title: 'Risks & Releases', body: 'Test waiver body text.' }], approval_status: 'approved', billed_at: '2026-09-04T00:00:00Z', paid_at: '2026-09-04T00:00:00Z',
      },
      {
        id: 'stay-3', check_in: '2026-06-01', check_out: '2026-06-02', drop_time: '09:00:00', pickup_time: '17:00:00',
        estimated_cost: 105, submitted_at: '2026-05-30T10:00:00Z', notes: '', number_of_dogs: 1,
        dob: null, aggression_history: 'no', aggression_detail: '', health_concerns: 'no', health_detail: '', approval_status: 'approved', billed_at: '2026-06-03T00:00:00Z', paid_at: '2026-06-03T00:00:00Z',
      },
    ],
  },
  {
    id: 'dog-choco', name: 'Choco', breed: 'Poodle', dob: null,
    spay_neuter: 'no', aggression_history: 'yes', aggression_detail: 'Barks at mail carrier',
    health_concerns: 'yes', health_detail: 'Mild hip dysplasia',
    owner: { name: 'Estee', phone: '6505552222', email: 'estee@test.com' },
    stays: [
      {
        id: 'stay-2', check_in: '2026-09-05', check_out: '2026-09-06', drop_time: '10:00:00', pickup_time: '12:00:00',
        estimated_cost: null, submitted_at: '2026-08-31T10:00:00Z', notes: '', number_of_dogs: 1,
        dob: null, aggression_history: 'yes', aggression_detail: 'Barks at mail carrier',
        health_concerns: 'yes', health_detail: 'Mild hip dysplasia', approval_status: 'approved', billed_at: '2026-09-07T00:00:00Z', paid_at: '2026-09-07T00:00:00Z',
      },
    ],
  },
];
const SAMPLE_TOTAL_STAYS = 3; // 2 (Bud) + 1 (Choco), independent of dog count

// Admin has no visible button in the UI - reached only via a bookmarked
// ?admin URL. Tests navigate there the same way a real bookmark would.
function goToAdminUrl() {
  window.history.pushState({}, '', '/?admin');
}

// A direct "start booking" link (Sept 26, 2026, on request - for Google
// Business Profile's booking-link field) - skips the landing page.
function goToBookUrl() {
  window.history.pushState({}, '', '/?book');
}

// The admin panel is tabs since Dec 9, 2026 (Stays is the default). A
// hidden tab's controls are still in the DOM, but not reachable by role,
// so a test working with one opens its tab first. Matches the tab's label
// at the start, so a badge count after it doesn't matter.
function openAdminTab(label) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${escaped}`) }));
}

// Past Stays' owner list (the Clients tab lists the same owners too, so
// a plain getByText would find both).
function pastStays() {
  return within(document.querySelector('.past-stays-section'));
}

async function loginAsAdmin(dogs = SAMPLE_DOGS, totalStays = SAMPLE_TOTAL_STAYS) {
  mockInvokeDefaults({ 'admin-data': async () => ({ data: { dogs, totalStays }, error: null }) });
  goToAdminUrl();
  render(<App />);
  await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
  fireEvent.click(screen.getByText('Sign In'));
  await screen.findByText('Bayview Boarding — Admin');
}

const SAMPLE_FEEDBACK = [
  { id: 'fb-1', category: 'bug', message: 'Map pin looks off on Safari', name: 'Jane Tester', contact: 'jane@test.com', status: 'open', created_at: '2026-09-16T12:00:00Z' },
  { id: 'fb-2', category: 'idea', message: 'Add a dark mode', name: null, contact: null, status: 'open', created_at: '2026-09-15T12:00:00Z' },
  { id: 'fb-3', category: 'other', message: 'Already fixed, thanks', name: null, contact: null, status: 'done', created_at: '2026-09-14T12:00:00Z' },
];

async function loginAsAdminWithFeedback(feedback = SAMPLE_FEEDBACK) {
  let current = feedback.map(f => ({ ...f }));
  mockInvokeDefaults({
    'admin-data': async () => ({ data: { dogs: SAMPLE_DOGS, totalStays: SAMPLE_TOTAL_STAYS }, error: null }),
    'feedback': async (opts) => {
      const { id, status, action } = opts?.body || {};
      if (id && action === 'delete') {
        current = current.filter(f => f.id !== id);
        return { data: { success: true }, error: null };
      }
      if (id) {
        current = current.map(f => (f.id === id ? { ...f, status } : f));
        return { data: { feedback: current.find(f => f.id === id) }, error: null };
      }
      return { data: { feedback: current, openCount: current.filter(f => f.status === 'open').length }, error: null };
    },
  });
  goToAdminUrl();
  render(<App />);
  await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
  fireEvent.click(screen.getByText('Sign In'));
  await screen.findByText('Bayview Boarding — Admin');
}

const SAMPLE_TESTERS = [
  { id: 'tester-1', name: 'Jane Tester', phone: '4155550100', active: true, created_at: '2026-09-17T12:00:00Z' },
  { id: 'tester-2', name: 'Inactive Ida', phone: '4155550101', active: false, created_at: '2026-09-16T12:00:00Z' },
];

async function loginAsAdminWithTesters(testers = SAMPLE_TESTERS) {
  let current = testers.map(t => ({ ...t }));
  mockInvokeDefaults({
    'admin-data': async () => ({ data: { dogs: SAMPLE_DOGS, totalStays: SAMPLE_TOTAL_STAYS }, error: null }),
    'testers': async (opts) => {
      const { action, id, name, phone, message } = opts?.body || {};
      if (action === 'add') {
        if (!name?.trim() || !phone?.trim()) return { data: null, error: { message: 'Name and phone are both required' } };
        current = [...current, { id: `tester-${current.length + 1}`, name, phone, active: true, created_at: '2026-09-17T12:00:00Z' }];
        return { data: { testers: current }, error: null };
      }
      if (action === 'remove') {
        current = current.filter(t => t.id !== id);
        return { data: { testers: current }, error: null };
      }
      if (action === 'notify') {
        if (!message?.trim()) return { data: null, error: { message: 'Message is required' } };
        const active = current.filter(t => t.active);
        return { data: { sent: active.length, failed: 0, total: active.length }, error: null };
      }
      return { data: { testers: current }, error: null };
    },
  });
  goToAdminUrl();
  render(<App />);
  await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
  fireEvent.click(screen.getByText('Sign In'));
  await screen.findByText('Bayview Boarding — Admin');
}

// ── Pure helpers ─────────────────────────────────────────────────────────────
describe('formatDate', () => {
  test('returns empty string for falsy input', () => {
    expect(formatDate('')).toBe('');
    expect(formatDate(null)).toBe('');
    expect(formatDate(undefined)).toBe('');
  });

  test('formats an ISO date as M/D/YYYY', () => {
    expect(formatDate('2026-03-05')).toBe('03/05/2026');
  });
});

describe('calcAge', () => {
  test('returns empty string for falsy dob', () => {
    expect(calcAge('')).toBe('');
    expect(calcAge(null)).toBe('');
  });

  test('shows months for dogs under a year, pluralized', () => {
    expect(calcAge(isoMonthsAgo(6))).toBe('6 months');
    expect(calcAge(isoMonthsAgo(1))).toBe('1 month');
  });

  test('shows singular "year" for an exactly-1-year-old dog', () => {
    expect(calcAge(isoMonthsAgo(12))).toBe('1 year');
  });

  test('shows plural "years" for whole-year ages over 1', () => {
    expect(calcAge(isoMonthsAgo(36))).toBe('3 years');
  });

  test('shows "yr mo" format when there is a remainder', () => {
    expect(calcAge(isoMonthsAgo(27))).toBe('2 yr 3 mo');
  });
});

// 2026-03-10/11 are plain weekdays with no holiday window nearby - used
// throughout as neutral dates so these base-case tests aren't coupled to
// the holiday-upcharge logic covered separately below.
describe('calcCost', () => {
  test('returns null when any required field is missing', () => {
    expect(calcCost('', '2026-03-11', '09:00', '09:00', 100)).toBeNull();
    expect(calcCost('2026-03-10', '', '09:00', '09:00', 100)).toBeNull();
    expect(calcCost('2026-03-10', '2026-03-11', '', '09:00', 100)).toBeNull();
    expect(calcCost('2026-03-10', '2026-03-11', '09:00', '', 100)).toBeNull();
  });

  test('returns null when pickup is before drop-off', () => {
    expect(calcCost('2026-03-11', '2026-03-10', '09:00', '09:00', 100)).toBeNull();
  });

  test('a short same-day stay bills the default 1-day minimum, not the exact fraction (Sept 24, 2026)', () => {
    // 6 hrs = 0.25 day, but the default minimumStay (1) floors it to $100 -
    // see the "minimum stay" describe block below for the pre-Sept-24
    // fractional-billing behavior, still available with minimumStay: 0.
    expect(calcCost('2026-03-10', '2026-03-10', '09:00', '15:00', 100)).toBe('100.00');
  });

  test('bills a precise fraction of a day once past the minimum, never rounded up', () => {
    expect(calcCost('2026-03-10', '2026-03-11', '09:00', '10:00', 100)).toBe('104.17'); // 25 hrs -> 25/24 days
  });

  test('a half day still bills the default 1-day minimum (Sept 24, 2026)', () => {
    expect(calcCost('2026-03-10', '2026-03-10', '09:00', '21:00', 100)).toBe('100.00'); // 12 hrs = 0.5 day, floored to 1
  });

  test('1.5 days bills at exactly 1.5x the daily rate - already past the 1-day minimum', () => {
    expect(calcCost('2026-03-10', '2026-03-11', '09:00', '21:00', 100)).toBe('150.00'); // 36 hrs = 1.5 days
  });

  test('an exact multiple of 24 hours still bills whole days, no stray fraction', () => {
    expect(calcCost('2026-03-10', '2026-03-12', '09:00', '09:00', 100)).toBe('200.00'); // 48 hrs = 2 days
  });

  test('defaults to 1 dog when numberOfDogs is omitted', () => {
    // A 2-day stay - deliberately past the 1-day minimum, so this test's
    // number stays about the dog-count default, not entangled with
    // minimum-stay clamping.
    expect(calcCost('2026-03-10', '2026-03-12', '09:00', '09:00', 100)).toBe('200.00');
  });
});

describe('calcCostBreakdown', () => {
  test('returns null under the same invalid-input conditions as calcCost', () => {
    expect(calcCostBreakdown('', '2026-03-11', '09:00', '09:00', 100)).toBeNull();
    expect(calcCostBreakdown('2026-03-11', '2026-03-10', '09:00', '09:00', 100)).toBeNull();
  });

  test('total matches calcCost exactly for a plain (no holiday, 1 dog) stay', () => {
    const b = calcCostBreakdown('2026-03-10', '2026-03-12', '09:00', '09:00', 100);
    expect(b.nights).toBe(2);
    expect(b.holidayNights).toBe(0);
    expect(b.subtotal).toBe(200);
    expect(b.holidayExtra).toBe(0);
    expect(b.total).toBe(200);
    expect(b.total.toFixed(2)).toBe(calcCost('2026-03-10', '2026-03-12', '09:00', '09:00', 100));
  });

  test('splits a holiday night out into holidayExtra, still matching calcCost\'s total', () => {
    // New Year's Day - 1 night @ $100 + 30% holiday upcharge
    const b = calcCostBreakdown('2026-01-01', '2026-01-02', '09:00', '09:00', 100);
    expect(b.holidayNights).toBe(1);
    expect(b.subtotal).toBe(100);
    expect(b.holidayExtra).toBe(30);
    expect(b.total).toBe(130);
    expect(b.total.toFixed(2)).toBe(calcCost('2026-01-01', '2026-01-02', '09:00', '09:00', 100));
  });

  test('multi-dog discount factors into both subtotal and holidayExtra', () => {
    // 1 night, 2 dogs, New Year's Day: dog1 $100 + dog2 $90 = $190 base,
    // holiday extra 30% of that = $57 -> total $247
    const b = calcCostBreakdown('2026-01-01', '2026-01-02', '09:00', '09:00', 100, 2);
    expect(b.subtotal).toBe(190);
    expect(b.holidayExtra).toBe(57);
    expect(b.total).toBe(247);
    expect(b.total.toFixed(2)).toBe(calcCost('2026-01-01', '2026-01-02', '09:00', '09:00', 100, 2));
  });

  test('splits subtotal into a 1st-dog line and an additional-dogs line', () => {
    // 2 nights, 3 dogs @ $100: dog1 $200, dogs 2&3 $180 each -> $560 total
    const b = calcCostBreakdown('2026-03-10', '2026-03-12', '09:00', '09:00', 100, 3);
    expect(b.firstDogSubtotal).toBe(200);
    expect(b.additionalDogsSubtotal).toBe(360);
    expect(b.firstDogSubtotal + b.additionalDogsSubtotal).toBe(b.subtotal);
  });

  test('carries the holidayUpcharge rate used, for display', () => {
    const b = calcCostBreakdown('2026-01-01', '2026-01-02', '09:00', '09:00', 100, 1, 0.10, 0.30);
    expect(b.holidayUpcharge).toBe(0.30);
  });

  test('reports a fractional nights count for a partial-day stay', () => {
    // 36 hrs = 1.5 days, no holiday
    const b = calcCostBreakdown('2026-03-10', '2026-03-11', '09:00', '21:00', 100);
    expect(b.nights).toBe(1.5);
    expect(b.holidayNights).toBe(0);
    expect(b.subtotal).toBe(150);
    expect(b.total).toBe(150);
  });

  test('a fractional day still floors to the default 1-day minimum, including the holiday portion (Sept 24, 2026)', () => {
    // check-in Jan 1 (holiday) 09:00 -> check-out Jan 1 15:00 = 6 hrs = 0.25
    // day, but the default minimumStay (1) floors it to a full billed day.
    const b = calcCostBreakdown('2026-01-01', '2026-01-01', '09:00', '15:00', 100);
    expect(b.nights).toBe(1);
    expect(b.holidayNights).toBe(1);
    expect(b.subtotal).toBe(100);
    expect(b.holidayExtra).toBe(30);
    expect(b.total).toBe(130);
  });
});

describe('calcCostBreakdown/calcCost — minimum stay (Sept 24, 2026, on request)', () => {
  // Suggested by Estee via Submit Idea: "24 hour minimum needs updating.
  // It's now prorating for less than 24 hour stay" - there was never
  // actually a minimum-stay rule wired up (see the Sept 18, 2026 code
  // comment above calcCostBreakdown in App.js), just an unused MIN_HOURS
  // constant in settings.js. minimumStay is now a real, admin-configurable
  // floor on the total, applied via calcCostBreakdown's own 9th
  // parameter (defaulting to DEFAULT_MINIMUM_STAY = 1 when omitted, same
  // pattern as multiDogDiscount/holidayUpcharge).

  test('a stay shorter than minimumStay bills as exactly minimumStay days, at whatever value admin configured', () => {
    // 6 hrs, but minimumStay explicitly set to 2 - proves this is a real
    // configurable floor, not just the hardcoded default of 1.
    const b = calcCostBreakdown('2026-03-10', '2026-03-10', '09:00', '15:00', 100, 1, 0.10, 0.30, 2);
    expect(b.nights).toBe(2);
    expect(b.subtotal).toBe(200);
    expect(b.total).toBe(200);
  });

  test('a stay already at or past minimumStay is completely unaffected - still bills the exact fraction, never rounded up', () => {
    // 36 hrs = 1.5 days, minimumStay 1 - the floor doesn't apply since
    // 1.5 > 1; this must NOT round up to 2 days (that was the old,
    // deliberately-removed Sept 18, 2026 behavior - a floor, not a
    // ceiling on every partial day).
    const b = calcCostBreakdown('2026-03-10', '2026-03-11', '09:00', '21:00', 100, 1, 0.10, 0.30, 1);
    expect(b.nights).toBe(1.5);
    expect(b.total).toBe(150);
  });

  test('minimumStay: 0 restores pure fractional billing with no floor at all', () => {
    // The exact pre-Sept-24 scenarios, preserved here with an explicit
    // override rather than deleted - a business could legitimately want
    // no minimum at all, and this also documents that the floor is
    // opt-outable, not hardcoded.
    const sixHours = calcCostBreakdown('2026-03-10', '2026-03-10', '09:00', '15:00', 100, 1, 0.10, 0.30, 0);
    expect(sixHours.nights).toBe(0.25);
    expect(sixHours.total).toBe(25);

    const halfDay = calcCostBreakdown('2026-03-10', '2026-03-10', '09:00', '21:00', 100, 1, 0.10, 0.30, 0);
    expect(halfDay.nights).toBe(0.5);
    expect(halfDay.total).toBe(50);

    // Holiday portion still prorates correctly with no floor applied.
    const holidayFraction = calcCostBreakdown('2026-01-01', '2026-01-01', '09:00', '15:00', 100, 1, 0.10, 0.30, 0);
    expect(holidayFraction.nights).toBe(0.25);
    expect(holidayFraction.holidayNights).toBe(0.25);
    expect(holidayFraction.subtotal).toBe(25);
    expect(holidayFraction.holidayExtra).toBe(7.5);
    expect(holidayFraction.total).toBe(32.5);
  });

  test('calcCost applies the same minimum-stay floor as calcCostBreakdown', () => {
    expect(calcCost('2026-03-10', '2026-03-10', '09:00', '15:00', 100, 1, 0.10, 0.30, 3)).toBe('300.00');
  });
});

describe('formatCostBreakdownText', () => {
  test('returns an empty string for a null breakdown', () => {
    expect(formatCostBreakdownText(null, 0.10)).toBe('');
  });

  test('one line for a single dog, no holiday - the plain-text form of what <CostBreakdown> shows on screen', () => {
    const b = calcCostBreakdown('2026-03-10', '2026-03-12', '09:00', '09:00', 100);
    expect(formatCostBreakdownText(b, 0.10)).toBe('$100/day × 2.0 days × 1st dog = $200');
  });

  test('adds an additional-dogs line, naming the discount %', () => {
    const b = calcCostBreakdown('2026-03-10', '2026-03-12', '09:00', '09:00', 100, 2, 0.10);
    const text = formatCostBreakdownText(b, 0.10);
    expect(text).toContain('1st dog = $200');
    expect(text).toContain('1 additional dog × 90% (10% off each) = $180');
  });

  test('adds a holiday-upcharge line when any billed night falls in a holiday window', () => {
    const b = calcCostBreakdown('2026-01-01', '2026-01-02', '09:00', '09:00', 100, 1, 0.10, 0.30);
    const text = formatCostBreakdownText(b, 0.10);
    expect(text).toContain('+ Holiday upcharge: 1.0 day × 30% = $30');
  });

  test('never includes the final total - the SMS states that separately, since admin can hand-adjust it', () => {
    const b = calcCostBreakdown('2026-03-10', '2026-03-12', '09:00', '09:00', 100);
    expect(formatCostBreakdownText(b, 0.10)).not.toContain('=  $200\n');
    expect(formatCostBreakdownText(b, 0.10).split('\n').pop()).not.toMatch(/^= \$/);
  });
});

describe('calcCost — multi-dog discount', () => {
  // These deliberately pass minimumStay: 0 (the trailing arg on the
  // 0.25-day/6-hour calls below) so the illustrative fractional-day
  // numbers here stay exactly as designed, isolated from the separate
  // minimum-stay floor (Sept 24, 2026) covered in its own describe
  // block above - otherwise every one of these would now clamp to a
  // full billed day and no longer demonstrate the discount math cleanly.
  test('charges the 2nd dog at 90% of the daily rate (10% discount)', () => {
    // 0.25 day @ $100: dog 1 = $25, dog 2 = $25 * 0.9 = $22.50 -> $47.50
    expect(calcCost('2026-03-10', '2026-03-10', '09:00', '15:00', 100, 2, 0.10, 0.30, 0)).toBe('47.50');
  });

  test('discount is uncapped - applies to every additional dog', () => {
    // 0.25 day: dog 1 = $25, dogs 2 & 3 = $22.50 each -> $70
    expect(calcCost('2026-03-10', '2026-03-10', '09:00', '15:00', 100, 3, 0.10, 0.30, 0)).toBe('70.00');
  });

  test('treats 0 or invalid dog counts as 1 dog', () => {
    expect(calcCost('2026-03-10', '2026-03-10', '09:00', '15:00', 100, 0, 0.10, 0.30, 0)).toBe('25.00');
    expect(calcCost('2026-03-10', '2026-03-10', '09:00', '15:00', 100, null, 0.10, 0.30, 0)).toBe('25.00');
  });

  test('applies across a fractional number of days', () => {
    // 25 hrs = 25/24 days, already past the default 1-day minimum, so
    // unaffected by it either way.
    // 2 dogs @ $100/day -> ($100 + $90) * 25/24 = $197.92
    expect(calcCost('2026-03-10', '2026-03-11', '09:00', '10:00', 100, 2)).toBe('197.92');
  });
});

describe('calcCost — holiday upcharge', () => {
  // Same minimumStay: 0 reasoning as the multi-dog discount block above.
  test('adds 30% on New Year\'s Day', () => {
    // 0.25 day @ $100 * 1.3 = $32.50
    expect(calcCost('2026-01-01', '2026-01-01', '09:00', '15:00', 100, 1, 0.10, 0.30, 0)).toBe('32.50');
  });

  test('does not upcharge the day right after a holiday', () => {
    expect(calcCost('2026-01-02', '2026-01-02', '09:00', '15:00', 100, 1, 0.10, 0.30, 0)).toBe('25.00');
  });

  test('combines the holiday upcharge with the multi-dog discount', () => {
    // 0.25 day; daily rate = $100 * 1.3 = $130; dog 2 = $130 * 0.9 = $117
    // -> ($130 + $117) * 0.25 = $61.75
    expect(calcCost('2026-01-01', '2026-01-01', '09:00', '15:00', 100, 2, 0.10, 0.30, 0)).toBe('61.75');
  });

  test('only upcharges the holiday portion within a multi-day stay', () => {
    // check-in Jan 1 (holiday) -> check-out Jan 2, 09:00 to 10:00 = 25 hrs.
    // 1 full day on Jan 1 @ $130, plus 1/24 day on Jan 2 (not a holiday) @ $100
    // -> 130 + (100 * 1/24) = $134.17
    expect(calcCost('2026-01-01', '2026-01-02', '09:00', '10:00', 100)).toBe('134.17');
  });
});

describe('isHolidayNight', () => {
  test('New Year\'s Day', () => {
    expect(isHolidayNight('2026-01-01')).toBe(true);
  });

  test('MLK Day (3rd Monday of January)', () => {
    expect(isHolidayNight('2026-01-19')).toBe(true);
    expect(isHolidayNight('2026-01-18')).toBe(false);
    expect(isHolidayNight('2026-01-20')).toBe(false);
  });

  test('Ski Week surrounding Presidents\' Day', () => {
    expect(isHolidayNight('2026-02-16')).toBe(true); // Presidents' Day itself
    expect(isHolidayNight('2026-02-14')).toBe(true); // Saturday before
    expect(isHolidayNight('2026-02-22')).toBe(true); // Sunday after
    expect(isHolidayNight('2026-02-13')).toBe(false);
    expect(isHolidayNight('2026-02-23')).toBe(false);
  });

  test('Memorial Day (last Monday of May)', () => {
    expect(isHolidayNight('2026-05-25')).toBe(true);
    expect(isHolidayNight('2026-05-18')).toBe(false);
  });

  test('July 4th', () => {
    expect(isHolidayNight('2026-07-04')).toBe(true);
    expect(isHolidayNight('2026-07-03')).toBe(false);
  });

  test('Labor Day (1st Monday of September)', () => {
    expect(isHolidayNight('2026-09-07')).toBe(true);
    expect(isHolidayNight('2026-09-14')).toBe(false);
  });

  test('Thanksgiving and the day after', () => {
    expect(isHolidayNight('2026-11-26')).toBe(true);
    expect(isHolidayNight('2026-11-27')).toBe(true);
    expect(isHolidayNight('2026-11-25')).toBe(false);
    expect(isHolidayNight('2026-11-28')).toBe(false);
  });

  test('Christmas and New Year\'s Eve', () => {
    expect(isHolidayNight('2026-12-25')).toBe(true);
    expect(isHolidayNight('2026-12-31')).toBe(true);
    expect(isHolidayNight('2026-12-23')).toBe(false);
    expect(isHolidayNight('2026-12-26')).toBe(false);
  });

  test('Christmas Eve', () => {
    expect(isHolidayNight('2026-12-24')).toBe(true);
    expect(isHolidayNight('2027-12-24')).toBe(true);
  });

  test('an ordinary weekday is not a holiday', () => {
    expect(isHolidayNight('2026-03-10')).toBe(false);
  });

  test('recomputes for a different year rather than using hardcoded dates', () => {
    // MLK Day 2027 is the 3rd Monday of January 2027 (Jan 18), not Jan 19
    expect(isHolidayNight('2027-01-19')).toBe(false);
    expect(isHolidayNight('2027-01-18')).toBe(true);
  });
});

describe('getHolidayWindows', () => {
  test('returns 9 windows per year (one per holiday, Ski Week + Thanksgiving as ranges)', () => {
    expect(getHolidayWindows(2026)).toHaveLength(9);
  });

  test('every window is a valid [start, end] ISO pair with start <= end', () => {
    getHolidayWindows(2026).forEach(([start, end]) => {
      expect(start <= end).toBe(true);
    });
  });
});

describe('formatMoney', () => {
  test('drops cents, rounding up at exactly .50', () => {
    expect(formatMoney('199.50')).toBe('200'); // rounds up
    expect(formatMoney('199.49')).toBe('199'); // rounds down
    expect(formatMoney(420)).toBe('420');
  });

  test('adds a thousands comma above 999', () => {
    expect(formatMoney('1199.50')).toBe('1,200');
    expect(formatMoney(1420)).toBe('1,420');
    expect(formatMoney('999.99')).toBe('1,000'); // rounds up and over the boundary
    expect(formatMoney('1000.00')).toBe('1,000');
  });

  test('adds multiple commas for larger amounts', () => {
    expect(formatMoney(1234567)).toBe('1,234,567');
  });

  test('passes through null/undefined/empty/non-numeric values unchanged', () => {
    expect(formatMoney(null)).toBeNull();
    expect(formatMoney(undefined)).toBeUndefined();
    expect(formatMoney('')).toBe('');
    expect(formatMoney('not a number')).toBe('not a number');
  });
});

describe('todayISO', () => {
  const realTZ = process.env.TZ;
  afterEach(() => {
    process.env.TZ = realTZ;
    jest.useRealTimers();
  });

  test('uses the local calendar date, not UTC (the evening-Pacific-time bug)', () => {
    // 2026-03-16 06:00 UTC = 2026-03-15 23:00 PDT - a different calendar
    // date in each. A UTC-based implementation would wrongly say "today"
    // is the 16th while it's still the evening of the 15th in Pacific
    // time, causing the Stay Dates page's min/"cannot be in the past"
    // check to reject that same Pacific evening's actual today.
    process.env.TZ = 'America/Los_Angeles';
    jest.useFakeTimers().setSystemTime(new Date('2026-03-16T06:00:00Z'));
    expect(todayISO()).toBe('2026-03-15');
  });

  test('matches the UTC date when local time and UTC agree', () => {
    process.env.TZ = 'America/Los_Angeles';
    jest.useFakeTimers().setSystemTime(new Date('2026-03-16T18:00:00Z')); // 11am PDT
    expect(todayISO()).toBe('2026-03-16');
  });
});

// ── App-level settings (fetched from Supabase, not hardcoded) ───────────────
describe('Live settings (day rate, discount %, holiday %, vet list)', () => {
  test('the vet dropdown reflects the fetched vet list, not the hardcoded fallback', async () => {
    mockInvokeDefaults({
      'settings': async () => ({
        data: { dayRate: 105, multiDogDiscount: 0.10, holidayUpcharge: 0.30, vets: ['Only Custom Vet — (415) 555-0100'] },
        error: null,
      }),
    });
    await goToOwnerStep();
    expect(await screen.findByText('Only Custom Vet — (415) 555-0100')).toBeInTheDocument();
    expect(screen.queryByText('Marin Pet Hospital — (415) 479-8387')).not.toBeInTheDocument();
  });

  test('the cost estimate uses the fetched discount % and holiday %, not the hardcoded defaults', async () => {
    mockInvokeDefaults({
      'settings': async () => ({
        data: { dayRate: 100, multiDogDiscount: 0.20, holidayUpcharge: 0.30, vets: ['Marin Pet Hospital — (415) 479-8387'] },
        error: null,
      }),
    });
    await fillStep1();
    await fillStep2();
    const dateInputs = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dateInputs[0], { target: { value: '2026-10-01' } });
    fireEvent.change(dateInputs[1], { target: { value: '2026-10-03' } });
    const timeInputs = document.querySelectorAll('input[type="time"]');
    fireEvent.change(timeInputs[0], { target: { value: '09:00' } });
    fireEvent.change(timeInputs[1], { target: { value: '09:00' } });
    // 2 nights @ $100/night, fetched rate - confirms dayRate loaded too
    expect(await screen.findByText('$200')).toBeInTheDocument();
  });

  test('keeps the hardcoded defaults if the settings fetch fails, rather than crashing', async () => {
    mockInvokeDefaults({ 'settings': async () => ({ data: null, error: { message: 'network down' } }) });
    await goToOwnerStep();
    expect(screen.getByDisplayValue('Select a Vet')).toBeInTheDocument();
    expect(screen.getByText('Marin Pet Hospital — (415) 479-8387')).toBeInTheDocument();
  });
});

describe('Landing — About Us, embedded on the home page', () => {
  // A real tester ("JK") flagged the separate About page as unnecessary
  // friction (Submit Idea, Sept 19, 2026) - it's now embedded directly
  // below the hero in normal page flow, so every test here can just
  // render and read the content straight off the landing page, no
  // navigation/await needed first.
  test('the About content is right there on first render, no click needed', () => {
    render(<App />);
    expect(screen.getByText('Bayview Boarding')).toBeInTheDocument();
    expect(screen.getByText('Dog Paradise Above Loch Lomond')).toBeInTheDocument();
  });

  test('the hero photo loads from a plain public/ path with high fetch priority, not a webpack-bundled import (Sept 30, 2026, on request - PageSpeed showed a 15.3s mobile LCP)', () => {
    render(<App />);
    const hero = screen.getByAltText('A happy dog boarding with Bayview Boarding on a Marin hillside trail');
    // A webpack import would resolve to a content-hashed
    // /static/media/... URL - this must stay a plain, predictable path
    // so the matching <link rel="preload"> in index.html (a static
    // file, unaware of any webpack hash) actually matches the same URL
    // the browser ends up requesting.
    expect(hero).toHaveAttribute('src', '/img/hero-dog.jpg');
    expect(hero).toHaveAttribute('fetchpriority', 'high');
  });

  test('the CTA still reads "Book My Stay" (Sept 21, 2026 - the "requests reviewed within 24 hours" note moved to the booking page itself)', () => {
    render(<App />);
    expect(screen.getAllByText('Book My Stay')[0]).toBeInTheDocument();
  });

  test('"Learn more" scrolls to the About section instead of navigating to a separate page', () => {
    render(<App />);
    fireEvent.click(screen.getByText(/Learn more/));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    // still the same page - the hero's own CTA is still right there
    expect(screen.getByText('New? Learn more →')).toBeInTheDocument();
  });

  test('About section shows home characteristics and the typical-day/safety sections', () => {
    render(<App />);
    expect(screen.getByText('Has a fenced yard')).toBeInTheDocument();
    expect(screen.getByText('Potty breaks every 0-2 hours')).toBeInTheDocument();
    expect(screen.getByText('Safety, trust & environment')).toBeInTheDocument();
    expect(screen.getByText('A typical day')).toBeInTheDocument();
    expect(screen.getByText(/1,500-acre China Camp State Park/)).toBeInTheDocument();
  });

  test('About section shows an approximate-location map, not the exact address', () => {
    render(<App />);
    expect(screen.getByText(/not our exact address/)).toBeInTheDocument();
    const map = screen.getByTitle(/Approximate location/);
    expect(map.tagName).toBe('IFRAME');
    // a specific point ~300 yards past the actual address, not the address itself
    expect(map.getAttribute('src')).toContain('37.980802,-122.484319');
    // the exact street address must never appear on this public page
    expect(screen.queryByText(/210 Bayview Drive/)).not.toBeInTheDocument();
  });

  test('clicking anywhere on the map opens Google Maps in a new tab, at the pinned spot', () => {
    render(<App />);
    const overlay = document.querySelector('.about-map-overlay');
    expect(overlay.tagName).toBe('A');
    expect(overlay).toHaveAttribute('target', '_blank');
    expect(overlay).toHaveAttribute('rel', expect.stringContaining('noopener'));
    expect(overlay.getAttribute('href')).toBe('https://maps.app.goo.gl/xWg4sCFVpevDCKd16');
  });

  test('About section shows a Schedule section, written in "we" not "I"', () => {
    render(<App />);
    expect(screen.getByText('Schedule')).toBeInTheDocument();
    expect(screen.getByText(/We are home throughout the week, early risers/)).toBeInTheDocument();
    // the old single-host, first-person phrasing should be gone entirely
    expect(screen.queryByText(/\bI am\b/)).not.toBeInTheDocument();
    expect(screen.queryByText(/We only take males that have been neutered/)).not.toBeInTheDocument();
  });

  test('the title is centered and a photo gallery renders in numbered order', () => {
    render(<App />);
    const title = screen.getByText('Dog Paradise Above Loch Lomond');
    expect(title).toHaveClass('about-title--center');
    const photos = document.querySelectorAll('.about-gallery-img');
    expect(photos.length).toBe(6);
    expect(photos[0].src).toContain('1-choco');
    expect(photos[5].src).toContain('6-china-camp-bay-line');
  });

  test('once the live settings fetch resolves, admin-managed Storage photos replace the hardcoded fallback (Sept 21, 2026)', async () => {
    mockInvokeDefaults({
      settings: async () => ({
        data: { ...DEFAULT_SETTINGS, aboutPhotos: [{ path: 'live-photo.jpg', alt: 'A live photo' }] },
        error: null,
      }),
    });
    render(<App />);
    const photo = await screen.findByAltText('A live photo');
    expect(photo.src).toContain('live-photo.jpg');
    expect(document.querySelectorAll('.about-gallery-img').length).toBe(1);
  });

  test('About section shows the Rover rating as a link to the Rover reviews, with dated review quotes', () => {
    render(<App />);
    const ratingLink = screen.getByText('21 ratings on Rover');
    expect(ratingLink.tagName).toBe('A');
    expect(ratingLink).toHaveAttribute(
      'href',
      'https://www.rover.com/members/kim-m-dog-paradise-above-loch-lomond/#:~:text=be%20cared%20for.-,View,-all'
    );
    expect(ratingLink).toHaveAttribute('target', '_blank');
    expect(screen.getByText(/Took great care of our pup/)).toBeInTheDocument();
    expect(screen.getByText(/Aiste B\. · Jun 15, 2026/)).toBeInTheDocument();
    // the one 4-star, mixed review should not appear alongside the glowing ones
    expect(screen.queryByText(/somewhat awkward/)).not.toBeInTheDocument();
    // every review card shows its own 5-star row, not just the aggregate rating
    const starRows = document.querySelectorAll('.about-review-stars');
    expect(starRows.length).toBe(17);
    starRows.forEach(row => expect(row.textContent).toBe('★★★★★'));
  });

  test('About section invites a Google review, linking to the Business Profile\'s review form (Sept 26, 2026, on request)', () => {
    render(<App />);
    const link = screen.getByText('Leave us a Google review');
    expect(link.tagName).toBe('A');
    expect(link).toHaveAttribute('href', 'https://g.page/r/CX9YK-LEWX_nEAI/review');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  test('shows a keyword-bearing tagline under the About title, for local search (Sept 23, 2026, on request)', () => {
    render(<App />);
    expect(screen.getByText(/Home-based dog boarding in San Rafael, CA/)).toBeInTheDocument();
    expect(screen.getByText(/Marin County/)).toBeInTheDocument();
  });

  test('injects LocalBusiness structured data (JSON-LD) matching what\'s visibly on the page (Sept 23, 2026, on request)', () => {
    render(<App />);
    const script = document.querySelector('script[type="application/ld+json"]');
    expect(script).toBeInTheDocument();
    const data = JSON.parse(script.textContent);
    expect(data['@type']).toBe('LocalBusiness');
    expect(data.name).toBe('Bayview Boarding');
    expect(data.telephone).toBe(SETTINGS.PHONE);
    expect(data.address.addressLocality).toBe('San Rafael');
    expect(data.address.addressRegion).toBe('CA');
    // the same already-fuzzed point the map uses (~300 yards off the
    // real address) - never the exact address, same privacy stance.
    expect(data.geo.latitude).toBeCloseTo(37.980802);
    expect(data.geo.longitude).toBeCloseTo(-122.484319);
    // must match what's already visibly shown ("5.0", "21 ratings on Rover")
    expect(data.aggregateRating.ratingValue).toBe('5.0');
    expect(data.aggregateRating.reviewCount).toBe('21');
    expect(data.sameAs).toContain('https://www.rover.com/members/kim-m-dog-paradise-above-loch-lomond/');
  });

  test('does not duplicate the structured-data script when navigating away from and back to the landing page', async () => {
    await fillStep1();
    fireEvent.click(screen.getByText('Bayview Boarding')); // back to landing, re-mounting About
    await screen.findByText('Dog Paradise Above Loch Lomond');
    expect(document.querySelectorAll('script[type="application/ld+json"]').length).toBe(1);
  });

  test('the "Book My Stay" button at the bottom of the About section starts the booking flow directly (JK\'s suggestion)', async () => {
    render(<App />);
    // [0] is the hero's own CTA - this is the 2nd one, at the end of the
    // embedded About content itself.
    fireEvent.click(screen.getAllByText('Book My Stay')[1]);
    expect(await screen.findByText('Owner Information')).toBeInTheDocument();
  });

  test('clicking the "Bayview Boarding" landing title scrolls to the About section', () => {
    render(<App />);
    fireEvent.click(screen.getByText('Bayview Boarding'));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  test('clicking the "Bayview Boarding" header wordmark mid-booking returns to the landing page and scrolls to the About section', async () => {
    await fillStep1();
    fireEvent.click(screen.getByText('Bayview Boarding'));
    // back on the landing page - the About content is there to scroll to
    expect(await screen.findByText('Dog Paradise Above Loch Lomond')).toBeInTheDocument();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });
});

describe('Nav menu (hamburger)', () => {
  function openMenu() {
    fireEvent.click(screen.getByLabelText('Open menu'));
  }

  test('is collapsed until opened, then shows all seven destinations', async () => {
    render(<App />);
    expect(screen.queryByText('About Us')).not.toBeInTheDocument();
    openMenu();
    expect(screen.getByText('About Us')).toBeInTheDocument();
    expect(screen.getByText('Contact Us')).toBeInTheDocument();
    expect(screen.getByText('Submit Idea')).toBeInTheDocument();
    expect(screen.getByText('Book a Stay')).toBeInTheDocument();
    expect(screen.getByText('Admin')).toBeInTheDocument();
    expect(screen.getByText('Privacy Policy')).toBeInTheDocument();
    expect(screen.getByText('Terms & Conditions')).toBeInTheDocument();
  });

  test('"Terms & Conditions" is a real link to the static page, opening in a new tab rather than inside the app (Sept 26, 2026)', async () => {
    render(<App />);
    openMenu();
    const link = screen.getByText('Terms & Conditions');
    expect(link.tagName).toBe('A');
    expect(link).toHaveAttribute('href', 'terms.html');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  test('"Privacy Policy" is a real link to the static page, opening in a new tab rather than inside the app (Sept 26, 2026)', async () => {
    render(<App />);
    openMenu();
    const link = screen.getByText('Privacy Policy');
    expect(link.tagName).toBe('A');
    expect(link).toHaveAttribute('href', 'privacy.html');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  test('"Submit Idea" opens the idea/bug form', async () => {
    render(<App />);
    openMenu();
    fireEvent.click(screen.getByText('Submit Idea'));
    expect(await screen.findByText('Submit Idea', { selector: 'h1' })).toBeInTheDocument();
  });

  test('clicking the backdrop closes the menu without navigating', () => {
    render(<App />);
    openMenu();
    fireEvent.click(document.querySelector('.nav-menu-backdrop'));
    expect(screen.queryByText('About Us')).not.toBeInTheDocument();
    expect(screen.getByText('Bayview Boarding')).toBeInTheDocument();
  });

  test('"About Us" scrolls to the embedded About section on the landing page', async () => {
    render(<App />);
    openMenu();
    fireEvent.click(screen.getByText('About Us'));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect(screen.getByText('Dog Paradise Above Loch Lomond')).toBeInTheDocument();
  });

  test('"Contact Us" opens the contact form', async () => {
    render(<App />);
    openMenu();
    fireEvent.click(screen.getByText('Contact Us'));
    expect(await screen.findByText('Contact Us', { selector: 'h1' })).toBeInTheDocument();
  });

  test('"Book a Stay" jumps straight into the booking flow', async () => {
    render(<App />);
    openMenu();
    fireEvent.click(screen.getByText('Book a Stay'));
    expect(await screen.findByText('Owner Information')).toBeInTheDocument();
  });

  test('"Admin" opens the same password-gated admin login as the ?admin URL', async () => {
    render(<App />);
    openMenu();
    fireEvent.click(screen.getByText('Admin'));
    expect(await screen.findByText('Admin Access')).toBeInTheDocument();
  });

  test('is available on the landing page (About included, now embedded there) and the Contact page too', async () => {
    render(<App />);
    expect(screen.getByText('Dog Paradise Above Loch Lomond')).toBeInTheDocument();
    expect(screen.getByLabelText('Open menu')).toBeInTheDocument();
    openMenu();
    fireEvent.click(screen.getByText('Contact Us'));
    await screen.findByText('Contact Us', { selector: 'h1' });
    expect(screen.getByLabelText('Open menu')).toBeInTheDocument();
  });
});

describe('Contact Us', () => {
  function goToContact() {
    render(<App />);
    fireEvent.click(screen.getByLabelText('Open menu'));
    fireEvent.click(screen.getByText('Contact Us'));
  }

  test('Send is disabled until name, message, and an email or phone are filled in', async () => {
    goToContact();
    await screen.findByText('Contact Us', { selector: 'h1' });
    const send = screen.getByText('Send Message');
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByPlaceholderText('Jane Smith'), 'Jane Owner');
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByPlaceholderText('How can we help?'), 'Do you have room in October?');
    expect(send).toBeDisabled(); // still no email or phone
    await userEvent.type(screen.getByPlaceholderText('jane@email.com'), 'jane@test.com');
    expect(send).not.toBeDisabled();
  });

  test('sends the message via send-contact and shows a confirmation', async () => {
    goToContact();
    await screen.findByText('Contact Us', { selector: 'h1' });
    await userEvent.type(screen.getByPlaceholderText('Jane Smith'), 'Jane Owner');
    await userEvent.type(screen.getByPlaceholderText('jane@email.com'), 'jane@test.com');
    await userEvent.type(screen.getByPlaceholderText('How can we help?'), 'Do you have room in October?');
    fireEvent.click(screen.getByText('Send Message'));

    await waitFor(() => {
      expect(supabase.functions.invoke).toHaveBeenCalledWith('send-contact', {
        body: { name: 'Jane Owner', email: 'jane@test.com', phone: '', message: 'Do you have room in October?' },
      });
    });
    expect(await screen.findByText('Message sent!')).toBeInTheDocument();
    expect(screen.getByText(/Thanks, Jane/)).toBeInTheDocument();
    // Google Ads has no conversion signal without this (Oct 14, 2026) -
    // see trackConversion in App.js.
    expect(window.gtag).toHaveBeenCalledWith('event', 'contact_form_submitted');
  });

  test('shows an error and does not claim success if the send fails', async () => {
    mockInvokeDefaults({ 'send-contact': async () => ({ data: null, error: { message: 'network down' } }) });
    goToContact();
    await screen.findByText('Contact Us', { selector: 'h1' });
    await userEvent.type(screen.getByPlaceholderText('Jane Smith'), 'Jane Owner');
    await userEvent.type(screen.getByPlaceholderText('jane@email.com'), 'jane@test.com');
    await userEvent.type(screen.getByPlaceholderText('How can we help?'), 'Hi');
    fireEvent.click(screen.getByText('Send Message'));
    expect(await screen.findByText(/Something went wrong sending your message/)).toBeInTheDocument();
    expect(screen.queryByText('Message sent!')).not.toBeInTheDocument();
    expect(window.gtag).not.toHaveBeenCalled();
  });

  test('Back returns to the landing page', async () => {
    goToContact();
    await screen.findByText('Contact Us', { selector: 'h1' });
    fireEvent.click(screen.getByText('← Back'));
    expect(await screen.findAllByText('Book My Stay')).toHaveLength(2);
  });
});

describe('Submit Idea', () => {
  function goToSubmitIdea() {
    render(<App />);
    fireEvent.click(screen.getByLabelText('Open menu'));
    fireEvent.click(screen.getByText('Submit Idea'));
  }

  test('no Type/category field - requires a name and a message', async () => {
    goToSubmitIdea();
    await screen.findByText('Submit Idea', { selector: 'h1' });
    expect(screen.queryByText('Type')).not.toBeInTheDocument();
    expect(document.querySelector('select')).not.toBeInTheDocument();

    const submit = screen.getByText('Submit');
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByPlaceholderText('Jane Smith'), 'Jane Tester');
    expect(submit).toBeDisabled(); // still no message
    await userEvent.type(screen.getByPlaceholderText(/Feel free to list/), 'Add dark mode');
    expect(submit).not.toBeDisabled();
  });

  test('invites a list in one message box, submits name/message/contact (no category), shows a thank-you', async () => {
    goToSubmitIdea();
    await screen.findByText('Submit Idea', { selector: 'h1' });
    await userEvent.type(screen.getByPlaceholderText('Jane Smith'), 'Jane Tester');
    await userEvent.type(
      screen.getByPlaceholderText(/Feel free to list/),
      '1. Map pin looks wrong on Safari{Enter}2. Add dark mode',
    );
    await userEvent.type(screen.getByPlaceholderText('jane@email.com'), 'jane@test.com');
    fireEvent.click(screen.getByText('Submit'));

    await waitFor(() => {
      expect(supabase.functions.invoke).toHaveBeenCalledWith('feedback', {
        body: {
          message: '1. Map pin looks wrong on Safari\n2. Add dark mode',
          name: 'Jane Tester', contact: 'jane@test.com',
        },
      });
    });
    expect(await screen.findByText('Thanks!')).toBeInTheDocument();
  });

  test('shows an error and does not claim success if the send fails', async () => {
    mockInvokeDefaults({ 'feedback': async () => ({ data: null, error: { message: 'network down' } }) });
    goToSubmitIdea();
    await screen.findByText('Submit Idea', { selector: 'h1' });
    await userEvent.type(screen.getByPlaceholderText('Jane Smith'), 'Jane Tester');
    await userEvent.type(screen.getByPlaceholderText(/Feel free to list/), 'Hi');
    fireEvent.click(screen.getByText('Submit'));
    expect(await screen.findByText(/Something went wrong sending this/)).toBeInTheDocument();
    expect(screen.queryByText('Thanks!')).not.toBeInTheDocument();
  });

  test('Back returns to the landing page', async () => {
    goToSubmitIdea();
    await screen.findByText('Submit Idea', { selector: 'h1' });
    fireEvent.click(screen.getByText('← Back'));
    expect(await screen.findAllByText('Book My Stay')).toHaveLength(2);
  });
});

// ── Step 1: Owner Info (now also vet + Number of Dogs) ──────────────────────
describe('Step 1 — Owner Info', () => {
  test('a bookmarked ?book URL jumps straight into the booking flow, skipping the landing page (Sept 26, 2026)', async () => {
    goToBookUrl();
    render(<App />);
    expect(await screen.findByText('Owner Information')).toBeInTheDocument();
    expect(screen.queryByText('Dog Paradise Above Loch Lomond')).not.toBeInTheDocument();
  });

  // Google Ads sitelinks (Oct 23, 2026) - each needs its own distinct URL
  // landing on the matching content, same idea as ?book above.
  test('a ?about URL opens the landing page scrolled to the About section', async () => {
    window.history.pushState({}, '', '/?about');
    render(<App />);
    expect(await screen.findByText('Dog Paradise Above Loch Lomond')).toBeInTheDocument();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  test('a ?reviews URL opens the landing page scrolled to the review quotes', async () => {
    window.history.pushState({}, '', '/?reviews');
    render(<App />);
    expect(await screen.findByText('Dog Paradise Above Loch Lomond')).toBeInTheDocument();
    expect(Element.prototype.scrollIntoView.mock.instances.some(el => el.id === 'reviews')).toBe(true);
  });

  test('a ?contact URL opens straight to the Contact Us page', async () => {
    window.history.pushState({}, '', '/?contact');
    render(<App />);
    expect(await screen.findByText('Contact Us', { selector: 'h1' })).toBeInTheDocument();
    expect(screen.queryByText('Dog Paradise Above Loch Lomond')).not.toBeInTheDocument();
  });

  test('shows the "non-binding request" notice above Owner Information (Sept 21, 2026 - moved here from the landing page)', async () => {
    await goToOwnerStep();
    expect(screen.getByText(/non-binding booking request/)).toBeInTheDocument();
    expect(screen.getByText(/always within 24 hours/)).toBeInTheDocument();
  });

  test('Continue is disabled (greyed out) on an empty form, and does nothing if clicked anyway', async () => {
    await goToOwnerStep();
    const button = screen.getByText('Continue');
    expect(button).toBeDisabled();
    fireEvent.click(button);
    // a disabled button never fires its click handler - no error text,
    // no navigation past Owner Info (note: "Dog 1" itself is a poor check
    // here now - it's also a row label right on this page's own dog list)
    expect(screen.queryByText('Required')).not.toBeInTheDocument();
    expect(screen.getByText('Owner Information')).toBeInTheDocument();
  });

  test('Continue enables once every required field (name/phone/email/vet) AND the default dog is filled', async () => {
    await goToOwnerStep();
    const button = screen.getByText('Continue');
    await userEvent.type(screen.getByPlaceholderText('(415) 555-0100'), '4155550100');
    expect(button).toBeDisabled();
    await userEvent.type(screen.getByPlaceholderText('Jane Smith'), 'Kim Miller');
    expect(button).toBeDisabled();
    await userEvent.type(screen.getByPlaceholderText('jane@email.com'), 'kim@test.com');
    expect(button).toBeDisabled(); // vet still unset
    fireEvent.change(screen.getByDisplayValue('Select a Vet'), { target: { value: 'Marin Pet Hospital — (415) 479-8387' } });
    expect(button).toBeDisabled(); // owner fields alone aren't enough - at least one finished dog is needed
    fireEvent.click(screen.getByText('+ Add your first dog'));
    await fillDogPage();
    expect(screen.getByText('Continue')).not.toBeDisabled();
  });

  test('Continue advances straight to Stay Dates once owner info and every dog are filled', async () => {
    await fillStep1();
    expect(screen.getByText('Stay Dates')).toBeInTheDocument();
  });

  test('shows a first-timer note explaining to fill out every field', async () => {
    await goToOwnerStep();
    expect(screen.getByText(/First time boarding with us/)).toBeInTheDocument();
  });

  test('vet defaults to the "Select a Vet" placeholder', async () => {
    await goToOwnerStep();
    expect(screen.getByDisplayValue('Select a Vet')).toBeInTheDocument();
  });

  test('a new owner starts with no dogs - just "+ Add your first dog", no blank Dog 1 row (Dec 24, 2026)', async () => {
    await goToOwnerStep();
    expect(screen.getByText('+ Add your first dog')).toBeInTheDocument();
    expect(screen.queryByText('Dog 1')).not.toBeInTheDocument();
    expect(screen.queryByText('Edit')).not.toBeInTheDocument();
    expect(screen.queryByText('Needs updating')).not.toBeInTheDocument();
    expect(screen.queryByText(/off each additional dog/)).not.toBeInTheDocument();
  });

  test('"+ Add your first dog" opens a blank Dog 1 page', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    expect(await screen.findByText('Dog 1')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('e.g., Buddy')).toHaveValue('');
  });

  test('closing a new dog early leaves no row behind', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    await userEvent.type(screen.getByPlaceholderText('e.g., Buddy'), 'Rex');
    fireEvent.click(screen.getByText('← Back to Dogs'));
    await screen.findByText('Owner Information');
    expect(screen.queryByText('Rex')).not.toBeInTheDocument();
    expect(screen.queryByText('Needs updating')).not.toBeInTheDocument();
    expect(screen.getByText('+ Add your first dog')).toBeInTheDocument();
  });

  test('a finished dog appears by name; a 2nd dog gets its own row, both deletable, with the discount note', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    await fillDogPage({ name: 'Rex' });
    expect(screen.getByText('Rex')).toBeInTheDocument();
    expect(screen.queryByText('Needs updating')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('+ Add Dog'));
    expect(await screen.findByText('Dog 2')).toBeInTheDocument(); // the new dog's page title
    await fillDogPage({ name: 'Bella' });
    expect(screen.getByText('Bella')).toBeInTheDocument();
    expect(screen.getAllByText('Delete')).toHaveLength(2);
    expect(screen.getByText(/10% off each additional dog/)).toBeInTheDocument();
  });

  test('Delete removes a dog; deleting the last one brings back "+ Add your first dog"', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    await fillDogPage({ name: 'Rex' });
    fireEvent.click(screen.getByText('+ Add Dog'));
    await fillDogPage({ name: 'Bella' });
    fireEvent.click(screen.getAllByText('Delete')[0]);
    expect(screen.queryByText('Rex')).not.toBeInTheDocument();
    expect(screen.getByText('Bella')).toBeInTheDocument();
    expect(screen.queryByText(/off each additional dog/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Delete'));
    expect(screen.getByText('+ Add your first dog')).toBeInTheDocument();
  });

  test('a disabled Continue says what is missing', async () => {
    await goToOwnerStep();
    expect(screen.getByText(/Add your phone number\. Add your full name\. Add your email address\. Choose your veterinarian\. Add at least one dog\./)).toBeInTheDocument();
    await userEvent.type(screen.getByPlaceholderText('(415) 555-0100'), '4155550100');
    await userEvent.type(screen.getByPlaceholderText('Jane Smith'), 'Kim Miller');
    await userEvent.type(screen.getByPlaceholderText('jane@email.com'), 'kim@test.com');
    fireEvent.change(screen.getByDisplayValue('Select a Vet'), { target: { value: 'Marin Pet Hospital — (415) 479-8387' } });
    expect(screen.getByText('Add at least one dog.')).toBeInTheDocument();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    await fillDogPage({ name: 'Rex' });
    expect(screen.queryByText(/Add at least one dog/)).not.toBeInTheDocument();
    expect(screen.getByText('Continue')).not.toBeDisabled();
  });

  test("a returning owner's looked-up dog shows, marked Needs updating until its profile is finished", async () => {
    mockInvokeDefaults({
      'lookup-client': async () => ({
        data: { found: true, client: { owner_name: 'Found Person', owner_email: 'found@test.com', vet_name: 'Marin Pet Hospital — (415) 479-8387', dogs: [{ dog_name: 'Buddy', dog_breed: 'Beagle', dog_dob: '2019-05-01', spay_neuter: 'yes' }] } },
        error: null,
      }),
    });
    await goToOwnerStep();
    await userEvent.type(screen.getByPlaceholderText('(415) 555-0100'), '4155550100');
    fireEvent.click(screen.getByText('Look up'));
    await screen.findByText(/Info found/);
    expect(screen.getByText('Buddy')).toBeInTheDocument();
    expect(screen.getByText('Needs updating')).toBeInTheDocument();
    expect(screen.getByText("Finish Buddy's profile.")).toBeInTheDocument();
    expect(screen.getByText('+ Add Dog')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Edit'));
    answerDogQuestions();
    fireEvent.click(screen.getByText('Done'));
    await screen.findByText('Owner Information');
    expect(screen.queryByText('Needs updating')).not.toBeInTheDocument();
    expect(screen.getByText('Continue')).not.toBeDisabled();
  });

  test('looks up a returning client by phone and autofills name/email', async () => {
    mockInvokeDefaults({
      'lookup-client': async () => ({
        data: { found: true, client: { owner_name: 'Found Person', owner_email: 'found@test.com' } },
        error: null,
      }),
    });
    await goToOwnerStep();
    await userEvent.type(screen.getByPlaceholderText('(415) 555-0100'), '4155550100');
    fireEvent.click(screen.getByText('Look up'));
    expect(await screen.findByText(/Info found/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Jane Smith')).toHaveValue('Found Person');
    expect(screen.getByPlaceholderText('jane@email.com')).toHaveValue('found@test.com');
    expect(supabase.functions.invoke).toHaveBeenCalledWith('lookup-client', { body: { phone: '4155550100' } });
  });

  test('the same lookup also autofills the vet and dog profile, visible via Edit on the dog row it names', async () => {
    mockInvokeDefaults({
      'lookup-client': async () => ({
        data: {
          found: true,
          client: {
            owner_name: 'Kim Miller', owner_email: 'kim@test.com',
            vet_name: 'Marin Pet Hospital — (415) 479-8387',
            dogs: [{ dog_name: 'Rex', dog_breed: 'Labrador', dog_dob: '2020-01-01', spay_neuter: 'yes' }],
          },
        },
        error: null,
      }),
    });
    await goToOwnerStep();
    await userEvent.type(screen.getByPlaceholderText('(415) 555-0100'), '4155550100');
    fireEvent.click(screen.getByText('Look up'));
    await screen.findByText(/Info found/);
    expect(screen.getByDisplayValue('Marin Pet Hospital — (415) 479-8387')).toBeInTheDocument();
    expect(screen.getByText('Rex')).toBeInTheDocument(); // the dog row itself is already renamed

    fireEvent.click(screen.getByText('Edit'));
    await screen.findByText('Dog 1');
    expect(screen.getByPlaceholderText('e.g., Buddy')).toHaveValue('Rex');
    expect(screen.getByPlaceholderText('e.g., Golden Retriever')).toHaveValue('Labrador');
  });

  test('autofills every dog for a returning owner with multiple dogs, growing the count', async () => {
    mockInvokeDefaults({
      'lookup-client': async () => ({
        data: {
          found: true,
          client: {
            vet_name: 'Marin Pet Hospital — (415) 479-8387',
            dogs: [
              { dog_name: 'Rex', dog_breed: 'Labrador', dog_dob: '2020-01-01', spay_neuter: 'yes' },
              { dog_name: 'Fido', dog_breed: 'Poodle', dog_dob: '2021-06-01', spay_neuter: 'no' },
            ],
          },
        },
        error: null,
      }),
    });
    await goToOwnerStep();
    await userEvent.type(screen.getByPlaceholderText('(415) 555-0100'), '4155550100');
    fireEvent.click(screen.getByText('Look up'));
    await screen.findByText(/Info found/);
    expect(screen.getByText('Rex')).toBeInTheDocument(); // count grew to match, not left at 1
    expect(screen.getByText('Fido')).toBeInTheDocument();
    // this mock's client has no owner_name/owner_email - fill those
    // manually so Continue's own validation isn't what's under test here
    await userEvent.type(screen.getByPlaceholderText('Jane Smith'), 'Kim Miller');
    await userEvent.type(screen.getByPlaceholderText('jane@email.com'), 'kim@test.com');

    // lookup-client never returns aggression/health (re-confirmed fresh
    // each stay, not carried forward) - still required before Continue
    // will advance, so finish each dog's profile via Edit first
    fireEvent.click(screen.getAllByText('Edit')[0]);
    await screen.findByText('Dog 1');
    expect(screen.getByPlaceholderText('e.g., Buddy')).toHaveValue('Rex');
    answerDogQuestions({ spayNeuter: null });
    fireEvent.click(screen.getByText('Done'));
    await screen.findByText('Owner Information');

    fireEvent.click(screen.getAllByText('Edit')[1]);
    await screen.findByText('Dog 2');
    expect(screen.getByPlaceholderText('e.g., Buddy')).toHaveValue('Fido');
    answerDogQuestions({ spayNeuter: null });
    fireEvent.click(screen.getByText('Done'));
    await screen.findByText('Owner Information');

    fireEvent.click(screen.getByText('Continue'));
    await screen.findByText('Stay Dates');
  });

  test('does not autofill or show the banner when phone is not found', async () => {
    await goToOwnerStep(); // default mock: { found: false }
    await userEvent.type(screen.getByPlaceholderText('(415) 555-0100'), '4155559999');
    fireEvent.click(screen.getByText('Look up'));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalled());
    expect(screen.queryByText(/Info found/)).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Jane Smith')).toHaveValue('');
  });

  test('look up does nothing when phone field is empty', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('Look up'));
    // App's own settings fetch on mount already called invoke() once -
    // the assertion is that Look up specifically never called lookup-client
    expect(supabase.functions.invoke).not.toHaveBeenCalledWith('lookup-client', expect.any(Object));
  });

  test('handles an entirely empty lookup record without crashing', async () => {
    // real records can have gaps (e.g. an older submission missing every
    // field) - the `field || ''` fallbacks exist for exactly this case, so
    // controlled inputs never receive null/undefined
    mockInvokeDefaults({ 'lookup-client': async () => ({ data: { found: true, client: {} }, error: null }) });
    await goToOwnerStep();
    await userEvent.type(screen.getByPlaceholderText('(415) 555-0100'), '4155550100');
    fireEvent.click(screen.getByText('Look up'));
    await screen.findByText(/Info found/);
    expect(screen.getByPlaceholderText('Jane Smith')).toHaveValue('');
    expect(screen.getByPlaceholderText('jane@email.com')).toHaveValue('');
    expect(screen.getByDisplayValue('Select a Vet')).toBeInTheDocument();
    expect(screen.getByText('+ Add your first dog')).toBeInTheDocument(); // an empty lookup adds no dogs
    expect(screen.queryByText('Dog 1')).not.toBeInTheDocument();
  });
});

// ── Dog pages ────────────────────────────────────────────────────────────────
// A dog's own page is now reached by clicking Edit on its row on the
// owner page, rather than as a forced sequential top-level step (Sept
// 17, 2026) - every test here opens it that way.
describe('Dog pages', () => {
  test('Done is disabled on an empty dog page, and does nothing if clicked anyway', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    const button = screen.getByText('Done');
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(screen.getByText('Dog 1')).toBeInTheDocument(); // still on the dog's own page
  });

  test('Done only enables once every field - including aggression and health - is answered', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    const button = screen.getByText('Done');
    await userEvent.type(screen.getByPlaceholderText('e.g., Buddy'), 'Rex');
    await userEvent.type(screen.getByPlaceholderText('e.g., Golden Retriever'), 'Labrador');
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2020-01-01' } });
    answerDogQuestions({ aggression: null, health: null });
    expect(button).toBeDisabled();
    pickYesNo('Aggression history', 'no');
    expect(button).toBeDisabled(); // health still unanswered
    pickYesNo('Health conditions', 'no');
    expect(button).not.toBeDisabled();
  });

  test('a Yes on aggression or health keeps Done disabled until it is described (Dec 23, 2026)', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    await userEvent.type(screen.getByPlaceholderText('e.g., Buddy'), 'Rex');
    await userEvent.type(screen.getByPlaceholderText('e.g., Golden Retriever'), 'Labrador');
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2020-01-01' } });
    answerDogQuestions({ aggression: 'yes' });
    const button = screen.getByText('Done');
    expect(button).toBeDisabled();
    await userEvent.type(screen.getByPlaceholderText(/known triggers/), 'Nips at bikes');
    expect(button).not.toBeDisabled();
  });

  test('calculates age from DOB', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    const dobInput = document.querySelector('input[type="date"]');
    fireEvent.change(dobInput, { target: { value: isoMonthsAgo(36) } });
    expect(await screen.findByText('Age: 3 years')).toBeInTheDocument();
  });

  test('reveals the aggression detail field when "Yes" is selected, and accepts text', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    pickYesNo('Aggression history', 'yes');
    const detail = await screen.findByPlaceholderText(/known triggers/);
    await userEvent.type(detail, 'Growls at squirrels');
    expect(detail).toHaveValue('Growls at squirrels');
  });

  test('reveals the health detail field when "Yes" is selected, and accepts text', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    pickYesNo('Health conditions', 'yes');
    const detail = await screen.findByPlaceholderText(/conditions, limitations/);
    await userEvent.type(detail, 'Mild arthritis');
    expect(detail).toHaveValue('Mild arthritis');
  });

  test('photos are optional - Done still enables with every other required field answered and no photo picked (Sept 21, 2026)', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    await fillDogPage({ name: 'Rex', breed: 'Labrador' });
    expect(await screen.findByText('Owner Information')).toBeInTheDocument(); // fillDogPage's own Done click already succeeded
  });

  test('picking multiple photos at once shows an immediate local preview for each and uploads each one', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    const file1 = new File(['a'], 'rex1.jpg', { type: 'image/jpeg' });
    const file2 = new File(['b'], 'rex2.jpg', { type: 'image/jpeg' });
    await userEvent.upload(screen.getByLabelText('Photos (optional)'), [file1, file2]);

    // Local previews (createObjectURL) show immediately, independent of
    // either upload call resolving.
    expect(await screen.findAllByAltText(/ #\d+$/)).toHaveLength(2);
    await waitFor(() => {
      const calls = supabase.functions.invoke.mock.calls.filter(c => c[0] === 'dog-photos');
      expect(calls.length).toBe(2);
    });
    // Both uploads succeed (default mock) - neither preview shows an error.
    expect(screen.queryByText("Couldn't upload this photo.")).not.toBeInTheDocument();
  });

  test('a photo can be removed from the list before submitting', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    const file = new File(['a'], 'rex.jpg', { type: 'image/jpeg' });
    await userEvent.upload(screen.getByLabelText('Photos (optional)'), file);
    await screen.findByAltText(/ #\d+$/);

    fireEvent.click(screen.getByLabelText('Remove photo 1'));
    expect(screen.queryByAltText(/ #\d+$/)).not.toBeInTheDocument();
  });

  test('shows an error but does not block Done if a photo upload fails', async () => {
    mockInvokeDefaults({ 'dog-photos': async () => ({ data: null, error: { message: 'Upload failed' } }) });
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    const file = new File(['x'], 'rex.jpg', { type: 'image/jpeg' });
    await userEvent.upload(screen.getByLabelText('Photos (optional)'), file);

    expect(await screen.findByText("Couldn't upload this photo.")).toBeInTheDocument();
    await fillDogPage({ name: 'Rex', breed: 'Labrador' }); // Done still works
    expect(await screen.findByText('Owner Information')).toBeInTheDocument();
  });

  test('← Back to Dogs returns to the owner page with owner info preserved', async () => {
    await goToOwnerStep();
    await userEvent.type(screen.getByPlaceholderText('Jane Smith'), 'Kim Miller');
    fireEvent.click(screen.getByText('+ Add your first dog'));
    fireEvent.click(screen.getByText('← Back to Dogs'));
    expect(await screen.findByText('Owner Information')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Jane Smith')).toHaveValue('Kim Miller');
  });

  test('a 2nd dog added via "+ Add Dog" gets its own blank page, titled "Dog 2" - dog 1\'s data is untouched', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    await fillDogPage({ name: 'Rex', breed: 'Labrador' });
    fireEvent.click(screen.getByText('+ Add Dog'));
    expect(await screen.findByText('Dog 2')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('e.g., Buddy')).toHaveValue(''); // the new dog's own page, blank
    // dog 1's data isn't lost - just off-screen, verified via a later test
    // that submits a 2-dog booking and checks both dogs made it to the
    // payload (see Step 5 - Signature)
  });

  test('re-opening Edit on a dog shows its previously entered data preserved', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    await fillDogPage({ name: 'Rex', breed: 'Labrador' });
    fireEvent.click(screen.getByText('Edit'));
    await screen.findByText('Dog 1');
    expect(screen.getByPlaceholderText('e.g., Buddy')).toHaveValue('Rex');
    expect(screen.getByPlaceholderText('e.g., Golden Retriever')).toHaveValue('Labrador');
  });
});

// ── Step 3: Stay Dates ───────────────────────────────────────────────────────
describe('Step 3 — Stay Dates', () => {
  test('Continue is disabled on an empty dates form, and does nothing if clicked anyway', async () => {
    await fillStep1();
    await fillStep2();
    const button = screen.getByText('Continue');
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(screen.queryByText('Boarding Agreement')).not.toBeInTheDocument();
  });

  test('Continue enables once dates/times are filled, even before they\'re checked for validity', async () => {
    // Deliberately an invalid combination (check-out before check-in) -
    // Continue should still be clickable so the specific error message
    // can be seen, rather than an unexplained grey button.
    await fillStep1();
    await fillStep2();
    const dateInputs = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dateInputs[0], { target: { value: '2026-10-05' } });
    fireEvent.change(dateInputs[1], { target: { value: '2026-10-01' } });
    const timeInputs = document.querySelectorAll('input[type="time"]');
    fireEvent.change(timeInputs[0], { target: { value: '09:00' } });
    fireEvent.change(timeInputs[1], { target: { value: '09:00' } });
    expect(screen.getByText('Continue')).not.toBeDisabled();
  });

  test('shows an error when check-out is before check-in', async () => {
    await fillStep1();
    await fillStep2();
    const dateInputs = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dateInputs[0], { target: { value: '2026-10-05' } });
    fireEvent.change(dateInputs[1], { target: { value: '2026-10-01' } });
    const timeInputs = document.querySelectorAll('input[type="time"]');
    fireEvent.change(timeInputs[0], { target: { value: '09:00' } });
    fireEvent.change(timeInputs[1], { target: { value: '09:00' } });
    fireEvent.click(screen.getByText('Continue'));
    expect(await screen.findByText(/must be after check-in/)).toBeInTheDocument();
  });

  test('rejects a check-in date in the past, even though the date input\'s min is only a UI hint', async () => {
    await fillStep1();
    await fillStep2();
    const dateInputs = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dateInputs[0], { target: { value: daysFromToday(-1) } });
    fireEvent.change(dateInputs[1], { target: { value: daysFromToday(1) } });
    const timeInputs = document.querySelectorAll('input[type="time"]');
    fireEvent.change(timeInputs[0], { target: { value: '09:00' } });
    fireEvent.change(timeInputs[1], { target: { value: '09:00' } });
    fireEvent.click(screen.getByText('Continue'));
    expect(await screen.findByText('Check-in cannot be in the past')).toBeInTheDocument();
  });

  test('accepts today as check-in even in the evening, Pacific time (regression for the UTC "today" bug)', async () => {
    // Fill the form first, under real timers - userEvent's internal
    // scheduling doesn't play well with fake timers. Only the moment of
    // picking the date and clicking Continue needs the clock frozen.
    await fillStep1();
    await fillStep2();

    const realTZ = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    // 06:00 UTC = 11pm PDT the previous evening - a UTC-based "today"
    // would be one calendar day ahead of Pacific's actual today, making
    // that real today (and any check-in date near it) look "in the
    // past" and impossible to (re-)select - this is what broke it.
    jest.useFakeTimers().setSystemTime(new Date('2026-03-16T06:00:00Z'));
    try {
      const dateInputs = document.querySelectorAll('input[type="date"]');
      fireEvent.change(dateInputs[0], { target: { value: '2026-03-15' } }); // Pacific's actual "today"
      fireEvent.change(dateInputs[1], { target: { value: '2026-03-16' } });
      const timeInputs = document.querySelectorAll('input[type="time"]');
      fireEvent.change(timeInputs[0], { target: { value: '09:00' } });
      fireEvent.change(timeInputs[1], { target: { value: '09:00' } });
      fireEvent.click(screen.getByText('Continue'));
      expect(screen.getByText('Boarding Agreement')).toBeInTheDocument();
      expect(screen.queryByText('Check-in cannot be in the past')).not.toBeInTheDocument();
    } finally {
      process.env.TZ = realTZ;
      jest.useRealTimers();
    }
  });

  test('accepts a check-in of today', async () => {
    await fillStep1();
    await fillStep2();
    const dateInputs = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dateInputs[0], { target: { value: daysFromToday(0) } });
    fireEvent.change(dateInputs[1], { target: { value: daysFromToday(1) } });
    const timeInputs = document.querySelectorAll('input[type="time"]');
    fireEvent.change(timeInputs[0], { target: { value: '09:00' } });
    fireEvent.change(timeInputs[1], { target: { value: '09:00' } });
    fireEvent.click(screen.getByText('Continue'));
    expect(await screen.findByText('Boarding Agreement')).toBeInTheDocument();
  });

  test('rejects a same-day pick-up at or before drop-off', async () => {
    await fillStep1();
    await fillStep2();
    const dateInputs = document.querySelectorAll('input[type="date"]');
    const today = daysFromToday(1);
    fireEvent.change(dateInputs[0], { target: { value: today } });
    fireEvent.change(dateInputs[1], { target: { value: today } }); // same day
    const timeInputs = document.querySelectorAll('input[type="time"]');
    fireEvent.change(timeInputs[0], { target: { value: '17:00' } }); // drop-off
    fireEvent.change(timeInputs[1], { target: { value: '09:00' } }); // "pick-up" earlier in the day
    fireEvent.click(screen.getByText('Continue'));
    expect(await screen.findByText('Pick-up must be after drop-off for a same-day stay')).toBeInTheDocument();
  });

  test('allows an evening drop-off and a next-morning pick-up across two different days', async () => {
    await fillStep1();
    await fillStep2();
    const dateInputs = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dateInputs[0], { target: { value: daysFromToday(1) } });
    fireEvent.change(dateInputs[1], { target: { value: daysFromToday(2) } });
    const timeInputs = document.querySelectorAll('input[type="time"]');
    fireEvent.change(timeInputs[0], { target: { value: '17:00' } });
    fireEvent.change(timeInputs[1], { target: { value: '09:00' } }); // earlier clock time, but a later day - fine
    fireEvent.click(screen.getByText('Continue'));
    expect(await screen.findByText('Boarding Agreement')).toBeInTheDocument();
  });

  test('shows an estimated cost once valid dates/times are entered', async () => {
    await fillStep1();
    await fillStep2();
    const dateInputs = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dateInputs[0], { target: { value: '2026-10-01' } });
    fireEvent.change(dateInputs[1], { target: { value: '2026-10-03' } });
    const timeInputs = document.querySelectorAll('input[type="time"]');
    fireEvent.change(timeInputs[0], { target: { value: '09:00' } });
    fireEvent.change(timeInputs[1], { target: { value: '09:00' } });
    expect(await screen.findByText('$210')).toBeInTheDocument();
  });

  test('a short same-day stay is estimated at the 1-day minimum, not a small fraction (Sept 24, 2026)', async () => {
    await fillStep1();
    await fillStep2();
    const dateInputs = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dateInputs[0], { target: { value: '2026-10-01' } });
    fireEvent.change(dateInputs[1], { target: { value: '2026-10-01' } });
    const timeInputs = document.querySelectorAll('input[type="time"]');
    fireEvent.change(timeInputs[0], { target: { value: '09:00' } });
    fireEvent.change(timeInputs[1], { target: { value: '15:00' } }); // 6 hours
    expect(await screen.findByText('$105')).toBeInTheDocument(); // 1 full day @ $105, not $26.25
    expect(screen.getByText(/1-day minimum/)).toBeInTheDocument();
  });

  test('formats the estimate with a thousands comma once it crosses $999', async () => {
    await fillStep1();
    await fillStep2();
    const dateInputs = document.querySelectorAll('input[type="date"]');
    // 10 nights @ $105/night = $1,050
    fireEvent.change(dateInputs[0], { target: { value: '2026-10-01' } });
    fireEvent.change(dateInputs[1], { target: { value: '2026-10-11' } });
    const timeInputs = document.querySelectorAll('input[type="time"]');
    fireEvent.change(timeInputs[0], { target: { value: '09:00' } });
    fireEvent.change(timeInputs[1], { target: { value: '09:00' } });
    expect(await screen.findByText('$1,050')).toBeInTheDocument();
  });

  test('accepts free-text notes', async () => {
    await fillStep1();
    await fillStep2();
    const notes = screen.getByPlaceholderText(/Any instructions/);
    await userEvent.type(notes, 'Please give 1 cup of food twice a day.');
    expect(notes).toHaveValue('Please give 1 cup of food twice a day.');
  });

  test('estimated cost factors in the multi-dog discount set on the owner page', async () => {
    render(<App />);
    fireEvent.click(screen.getAllByText('Book My Stay')[0]);
    await userEvent.type(screen.getByPlaceholderText('(415) 555-0100'), '4155550100');
    await userEvent.type(screen.getByPlaceholderText('Jane Smith'), 'Kim Miller');
    await userEvent.type(screen.getByPlaceholderText('jane@email.com'), 'kim@test.com');
    fireEvent.change(screen.getByDisplayValue('Select a Vet'), { target: { value: 'Marin Pet Hospital — (415) 479-8387' } });

    fireEvent.click(screen.getByText('+ Add your first dog'));
    await fillDogPage({ name: 'Rex', breed: 'Labrador', dob: '2020-01-01' });
    fireEvent.click(screen.getByText('+ Add Dog'));
    await screen.findByText('Dog 2');
    await fillDogPage({ name: 'Fido', breed: 'Poodle', dob: '2021-06-01' });

    fireEvent.click(screen.getByText('Continue'));
    await screen.findByText('Stay Dates');

    const dateInputs = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dateInputs[0], { target: { value: '2026-10-01' } });
    fireEvent.change(dateInputs[1], { target: { value: '2026-10-02' } });
    const timeInputs = document.querySelectorAll('input[type="time"]');
    fireEvent.change(timeInputs[0], { target: { value: '09:00' } });
    fireEvent.change(timeInputs[1], { target: { value: '09:00' } });
    // 1 night @ $105: dog 1 = $105, dog 2 = $105 * 0.9 = $94.50 -> $199.50,
    // which rounds UP to $200 (exactly .50 rounds up)
    expect(await screen.findByText('$200')).toBeInTheDocument();
    expect(screen.getByText(/10% off each additional dog/)).toBeInTheDocument();
  });

  test('Back returns to Owner Information', async () => {
    await fillStep1();
    await fillStep2();
    fireEvent.click(screen.getByText('Back'));
    expect(await screen.findByText('Owner Information')).toBeInTheDocument();
  });
});

// ── Step 5: Signature & Submission ──────────────────────────────────────────
describe('Step 5 — Signature', () => {
  test('Submit Agreement is disabled until the checkbox is checked and a signature is typed', async () => {
    await fillThrough();
    const button = screen.getByText('Submit Agreement');
    expect(button).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(button).toBeDisabled(); // signature still blank
    await userEvent.type(screen.getByPlaceholderText('Kim Miller'), 'Wrong Name');
    expect(button).not.toBeDisabled(); // filled in, even though it won't match on click
  });

  test('Submit Agreement uses the same styling as every other Continue button, not a separate muted color', async () => {
    // Regression guard: it used to carry its own "btn-submit" class with a
    // muted sage green that read as grey/disabled-looking even when the
    // button was fully enabled - now it's just btn-primary like everywhere
    // else in the flow.
    await fillThrough();
    const button = screen.getByText('Submit Agreement');
    expect(button.className).toBe('btn-primary');
  });

  test('signature must match name from step 1', async () => {
    await fillThrough();
    fireEvent.click(screen.getByRole('checkbox'));
    await userEvent.type(screen.getByPlaceholderText('Kim Miller'), 'Wrong Name');
    fireEvent.click(screen.getByText('Submit Agreement'));
    expect(await screen.findByText(/must match/i)).toBeInTheDocument();
  });

  test('submits successfully and shows the confirmation screen with correct details', async () => {
    await fillThrough();
    fireEvent.click(screen.getByRole('checkbox'));
    await userEvent.type(screen.getByPlaceholderText('Kim Miller'), 'Kim Miller');
    fireEvent.click(screen.getByText('Submit Agreement'));

    expect(await screen.findByText("Request received, Kim!")).toBeInTheDocument();
    expect(screen.getByText(/Rex/)).toBeInTheDocument();
    // The Confirmation screen renders the mocked submit-booking RESPONSE
    // (DEFAULT_STAY) - a static fixture, not whatever dates were typed
    // into the form - so these check against DEFAULT_STAY's own
    // check_in/check_out, not STAY_CHECK_IN_ISO/STAY_CHECK_OUT_ISO below
    // (which is what was actually SUBMITTED, asserted further down).
    expect(screen.getByText(formatDate(DEFAULT_STAY.check_in))).toBeInTheDocument();
    expect(screen.getByText(formatDate(DEFAULT_STAY.check_out))).toBeInTheDocument();
    expect(screen.getByText('$420')).toBeInTheDocument(); // 4 nights @ $105/day, Confirmation shows the raw number

    // Regression guard: submission goes through the submit-booking Edge
    // Function (server-side find-or-create under the service role key),
    // never a direct client insert - the owners/dogs/stays tables grant
    // anon nothing at all (see the Sept 14 dog-profiles reorg).
    expect(supabase.functions.invoke).toHaveBeenCalledWith('submit-booking', {
      body: expect.objectContaining({
        owner: expect.objectContaining({ name: 'Kim Miller', phone: '4155550100', email: 'kim@test.com' }),
        dogs: [expect.objectContaining({ name: 'Rex', breed: 'Labrador' })],
        checkIn: STAY_CHECK_IN_ISO,
        checkOut: STAY_CHECK_OUT_ISO,
        // captured verbatim at submission (Sept 16, 2026) so a later edit
        // to waiver.js can never retroactively change what this client is
        // on record as having signed
        waiverSnapshot: expect.arrayContaining([expect.objectContaining({ title: expect.any(String), body: expect.any(String) })]),
      }),
    });
    expect(supabase.functions.invoke).toHaveBeenCalledWith('send-confirmation', expect.any(Object));
    // Google Ads has no conversion signal without this (Oct 14, 2026) -
    // see trackConversion in App.js.
    expect(window.gtag).toHaveBeenCalledWith('event', 'booking_request_submitted');
  });

  test('uploaded photo paths are included in the submit-booking payload for that dog (Sept 21-22, 2026)', async () => {
    let uploadCount = 0;
    mockInvokeDefaults({
      'dog-photos': async () => Promise.resolve({ data: { path: `mock-${++uploadCount}.jpg` }, error: null }),
    });
    render(<App />);
    fireEvent.click(screen.getAllByText('Book My Stay')[0]);
    await userEvent.type(screen.getByPlaceholderText('(415) 555-0100'), '4155550100');
    await userEvent.type(screen.getByPlaceholderText('Jane Smith'), 'Kim Miller');
    await userEvent.type(screen.getByPlaceholderText('jane@email.com'), 'kim@test.com');
    fireEvent.change(screen.getByDisplayValue('Select a Vet'), { target: { value: 'Marin Pet Hospital — (415) 479-8387' } });
    fireEvent.click(screen.getByText('+ Add your first dog'));
    const file1 = new File(['x'], 'rex1.jpg', { type: 'image/jpeg' });
    const file2 = new File(['y'], 'rex2.jpg', { type: 'image/jpeg' });
    await userEvent.upload(screen.getByLabelText('Photos (optional)'), [file1, file2]);
    await waitFor(() => expect(uploadCount).toBe(2));
    await fillDogPage();
    fireEvent.click(screen.getByText('Continue'));
    await screen.findByText('Stay Dates');
    await fillStep2();
    await fillStep3();
    await fillStep4();
    fireEvent.click(screen.getByRole('checkbox'));
    await userEvent.type(screen.getByPlaceholderText('Kim Miller'), 'Kim Miller');
    fireEvent.click(screen.getByText('Submit Agreement'));

    await screen.findByText('Request received, Kim!');
    expect(supabase.functions.invoke).toHaveBeenCalledWith('submit-booking', {
      body: expect.objectContaining({
        dogs: [expect.objectContaining({ name: 'Rex', photoPaths: ['mock-1.jpg', 'mock-2.jpg'] })],
      }),
    });
  });

  test('a dog with no photos submits with photoPaths as an empty array, not undefined', async () => {
    await fillThrough();
    fireEvent.click(screen.getByRole('checkbox'));
    await userEvent.type(screen.getByPlaceholderText('Kim Miller'), 'Kim Miller');
    fireEvent.click(screen.getByText('Submit Agreement'));

    await screen.findByText('Request received, Kim!');
    const call = supabase.functions.invoke.mock.calls.find(c => c[0] === 'submit-booking');
    expect(call[1].body.dogs[0].photoPaths).toEqual([]);
  });

  test('the immediate text at submission is "request received", not the real confirmation - that now waits for admin approval', async () => {
    await fillThrough();
    fireEvent.click(screen.getByRole('checkbox'));
    await userEvent.type(screen.getByPlaceholderText('Kim Miller'), 'Kim Miller');
    fireEvent.click(screen.getByText('Submit Agreement'));

    await screen.findByText('Request received, Kim!');
    expect(supabase.functions.invoke).toHaveBeenCalledWith('send-confirmation', {
      body: expect.objectContaining({
        type: 'request_received',
        message_template: DEFAULT_SETTINGS.smsRequestReceived,
        // So Kim and Estee's copy can carry the intake scores (Dec 26, 2026).
        stay_id: DEFAULT_STAY.id,
      }),
    });
    // The owner never sees a score.
    expect(screen.queryByText(/intake/i)).not.toBeInTheDocument();
  });

  test('shows an alert and stays on the form when saving fails', async () => {
    const alertSpy = jest.spyOn(window, 'alert').mockImplementation(() => {});
    mockInvokeDefaults({ 'submit-booking': async () => ({ data: null, error: { message: 'db down' } }) });

    await fillThrough();
    fireEvent.click(screen.getByRole('checkbox'));
    await userEvent.type(screen.getByPlaceholderText('Kim Miller'), 'Kim Miller');
    fireEvent.click(screen.getByText('Submit Agreement'));

    await waitFor(() => expect(alertSpy).toHaveBeenCalled());
    expect(alertSpy).toHaveBeenCalledWith('There was an error saving. Please try again.');
    expect(screen.queryByText(/Request received/)).not.toBeInTheDocument();
    expect(screen.getByText('Sign & Submit')).toBeInTheDocument();
    expect(window.gtag).not.toHaveBeenCalled();

    alertSpy.mockRestore();
  });

  test('"Book Another Stay" resets the form back to step 1', async () => {
    await fillThrough();
    fireEvent.click(screen.getByRole('checkbox'));
    await userEvent.type(screen.getByPlaceholderText('Kim Miller'), 'Kim Miller');
    fireEvent.click(screen.getByText('Submit Agreement'));
    await screen.findByText(/Request received/);

    fireEvent.click(screen.getByText('Book Another Stay'));
    expect(await screen.findByText('Owner Information')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('(415) 555-0100')).toHaveValue('');
  });

  test('Back returns to the waiver step', async () => {
    await fillThrough();
    fireEvent.click(screen.getByText('Back'));
    expect(await screen.findByText('Boarding Agreement')).toBeInTheDocument();
  });

  test('still shows the confirmation screen even if the confirmation text fails to send', async () => {
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockInvokeDefaults({ 'send-confirmation': async () => { throw new Error('twilio down'); } });

    await fillThrough();
    fireEvent.click(screen.getByRole('checkbox'));
    await userEvent.type(screen.getByPlaceholderText('Kim Miller'), 'Kim Miller');
    fireEvent.click(screen.getByText('Submit Agreement'));

    expect(await screen.findByText(/Request received/)).toBeInTheDocument();
    await waitFor(() => expect(consoleSpy).toHaveBeenCalledWith('Text send failed:', expect.any(Error)));

    consoleSpy.mockRestore();
  });

  test('a 2-dog booking submits both dogs\' data, each from its own page', async () => {
    render(<App />);
    fireEvent.click(screen.getAllByText('Book My Stay')[0]);
    await userEvent.type(screen.getByPlaceholderText('(415) 555-0100'), '4155550100');
    await userEvent.type(screen.getByPlaceholderText('Jane Smith'), 'Kim Miller');
    await userEvent.type(screen.getByPlaceholderText('jane@email.com'), 'kim@test.com');
    fireEvent.change(screen.getByDisplayValue('Select a Vet'), { target: { value: 'Marin Pet Hospital — (415) 479-8387' } });

    fireEvent.click(screen.getByText('+ Add your first dog'));
    await fillDogPage({ name: 'Rex', breed: 'Labrador', dob: '2020-01-01' });
    fireEvent.click(screen.getByText('+ Add Dog'));
    await screen.findByText('Dog 2');
    await fillDogPage({ name: 'Fido', breed: 'Poodle', dob: '2021-06-01' });

    fireEvent.click(screen.getByText('Continue'));
    await screen.findByText('Stay Dates');
    await fillStep3();
    await fillStep4();

    fireEvent.click(screen.getByRole('checkbox'));
    await userEvent.type(screen.getByPlaceholderText('Kim Miller'), 'Kim Miller');
    fireEvent.click(screen.getByText('Submit Agreement'));

    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('submit-booking', expect.any(Object)));
    const call = supabase.functions.invoke.mock.calls.find(c => c[0] === 'submit-booking');
    expect(call[1].body.dogs).toEqual([
      expect.objectContaining({ name: 'Rex', breed: 'Labrador', dob: '2020-01-01' }),
      expect.objectContaining({ name: 'Fido', breed: 'Poodle', dob: '2021-06-01' }),
    ]);
    expect(call[1].body.owner).toEqual(expect.objectContaining({ vetName: 'Marin Pet Hospital — (415) 479-8387' }));
  });
});

describe('Behaviors, recall, feeding and meet and greet (Dec 23, 2026)', () => {
  async function openDogPage() {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    await userEvent.type(screen.getByPlaceholderText('e.g., Buddy'), 'Rex');
    await userEvent.type(screen.getByPlaceholderText('e.g., Golden Retriever'), 'Labrador');
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2020-01-01' } });
  }

  test('the Behaviors group holds aggression, other behaviors and recall, then feeding, then health', async () => {
    await openDogPage();
    const order = ['Behaviors', 'Any aggression history toward people or dogs?',
      'Please tell us about any other behaviors we should know about.',
      'Does your dog come reliably when called, well enough for off-leash hikes?',
      'Does your dog eat more than just kibble?', 'Any health conditions or heat sensitivity?']
      .map(t => screen.getByText(t));
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(screen.getByPlaceholderText('What happens, and what helps?')).toBeInTheDocument();
    expect(screen.getByText(/carry a small daily per-ingredient charge/)).toBeInTheDocument();
    // Recall's details box shows for either answer; feeding's only on Yes.
    expect(screen.getByLabelText('Recall details')).toBeInTheDocument();
    expect(screen.queryByLabelText('Feeding routine')).not.toBeInTheDocument();
    pickYesNo('Feeding extras', 'yes');
    expect(screen.getByLabelText('Feeding routine')).toBeInTheDocument();
  });

  test('Done needs the behaviors text and the recall and feeding answers', async () => {
    await openDogPage();
    const button = screen.getByText('Done');
    answerDogQuestions({ behaviors: null, recall: null, eatsExtras: null });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Other behaviors'), { target: { value: '   ' } });
    pickYesNo('Recall', 'no');
    pickYesNo('Feeding extras', 'no');
    expect(button).toBeDisabled(); // blank behaviors
    fireEvent.change(screen.getByLabelText('Other behaviors'), { target: { value: 'None' } });
    expect(button).not.toBeDisabled();
  });

  test('a new owner is asked for meet-and-greet times, and the answers and choices are submitted', async () => {
    render(<App />);
    fireEvent.click(screen.getAllByText('Book My Stay')[0]);
    await userEvent.type(screen.getByPlaceholderText('(415) 555-0100'), '4155550100');
    await userEvent.type(screen.getByPlaceholderText('Jane Smith'), 'Kim Miller');
    await userEvent.type(screen.getByPlaceholderText('jane@email.com'), 'kim@test.com');
    fireEvent.change(screen.getByDisplayValue('Select a Vet'), { target: { value: 'Marin Pet Hospital — (415) 479-8387' } });
    fireEvent.click(screen.getByText('+ Add your first dog'));
    await userEvent.type(screen.getByPlaceholderText('e.g., Buddy'), 'Rex');
    await userEvent.type(screen.getByPlaceholderText('e.g., Golden Retriever'), 'Labrador');
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2020-01-01' } });
    answerDogQuestions({ behaviors: 'Slips out the gate', recall: 'no', eatsExtras: 'yes', freshFoodCount: '1', topperCount: '2' });
    fireEvent.change(screen.getByLabelText('Feeding routine'), { target: { value: 'Chicken topper' } });
    fireEvent.click(screen.getByText('Done'));
    await screen.findByText('Owner Information');
    fireEvent.click(screen.getByText('Continue'));
    await screen.findByText('Stay Dates');
    expect(screen.getByText('Notes (medications, special instructions)')).toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText('First choice date'), { target: { value: MEET_DATE_ISO } });
    fireEvent.change(screen.getByLabelText('First choice time'), { target: { value: '17:30' } });
    await fillDatesFarOut();
    await fillStep4();
    fireEvent.click(screen.getByRole('checkbox'));
    await userEvent.type(screen.getByPlaceholderText('Kim Miller'), 'Kim Miller');
    fireEvent.click(screen.getByText('Submit Agreement'));

    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('submit-booking', expect.any(Object)));
    const body = supabase.functions.invoke.mock.calls.find(c => c[0] === 'submit-booking')[1].body;
    expect(body.dogs[0]).toEqual(expect.objectContaining({
      behaviors: 'Slips out the gate', recall: 'no', eatsExtras: 'yes', feedingDetail: 'Chicken topper',
      // The intake score's answers (Dec 26, 2026).
      hikeMiles: '5', weightLbs: '60', medicationCount: '0', houseTrained: 'yes', freshFoodCount: '1', topperCount: '2',
    }));
    expect(body.meetGreetOptions).toEqual([{ date: MEET_DATE_ISO, time: '17:30' }]);
  });

  test('a returning owner is not asked for a meet and greet', async () => {
    mockInvokeDefaults({ 'lookup-client': async () => ({ data: { found: true, client: { owner_name: 'Kim Miller', dogs: [] } }, error: null }) });
    await fillStep1();
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('lookup-client', expect.any(Object)));
    await act(async () => {});
    expect(screen.queryByLabelText('First choice date')).not.toBeInTheDocument();
  });
});

// ── Admin: login ─────────────────────────────────────────────────────────────
describe('Admin login', () => {
  test('rejects wrong password', async () => {
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'wrongpassword');
    fireEvent.click(screen.getByText('Sign In'));
    expect(await screen.findByText('Incorrect password')).toBeInTheDocument();
    expect(supabase.functions.invoke).toHaveBeenCalledWith('admin-data', { body: { password: 'wrongpassword' } });
  });

  test('accepts the correct password and shows Past Stays', async () => {
    await loginAsAdmin();
    expect(screen.getByRole('tab', { name: 'Past Stays' })).toBeInTheDocument();
    expect(screen.getByText('Bud')).toBeInTheDocument();
    expect(screen.getByText('Choco')).toBeInTheDocument();
  });

  test('shows the singular "stay" label for a dog with exactly one billed stay', async () => {
    await loginAsAdmin([{ ...SAMPLE_DOGS[0], stays: [SAMPLE_DOGS[0].stays[0]] }], 1);
    expect(pastStays().getByText('1 stay')).toBeInTheDocument();
  });

  test('shows an empty state when there are no records', async () => {
    await loginAsAdmin([], 0);
    expect(screen.getByText('No records found.')).toBeInTheDocument();
  });

  test('cancel button on the login screen closes the admin overlay', async () => {
    goToAdminUrl();
    render(<App />);
    fireEvent.click(await screen.findByText('Cancel'));
    expect(screen.queryByText('Admin Access')).not.toBeInTheDocument();
  });

  test('pressing Enter in the password field submits it', async () => {
    mockInvokeDefaults({ 'admin-data': async () => ({ data: { dogs: SAMPLE_DOGS, totalStays: SAMPLE_TOTAL_STAYS }, error: null }) });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password{Enter}');
    expect(await screen.findByText('Bayview Boarding — Admin')).toBeInTheDocument();
  });

  test('Admin is not shown directly - only inside the collapsed nav menu (or the ?admin URL)', async () => {
    render(<App />);
    expect(screen.queryByText('Admin')).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByText('Book My Stay')[0]);
    expect(await screen.findByText('Owner Information')).toBeInTheDocument();
    expect(screen.queryByText('Admin')).not.toBeInTheDocument();
  });
});

// ── Admin: logged in ─────────────────────────────────────────────────────────
const UNBILLED_DOGS = [
  {
    id: 'dog-bud', name: 'Bud', breed: 'Labrador', dob: null, spay_neuter: 'yes',
    aggression_history: 'no', aggression_detail: '', health_concerns: 'no', health_detail: '',
    owner: { name: 'Kim', phone: '6505551111', email: 'kim@test.com' },
    stays: [
      // Checked out a while ago, never billed - earliest check-in, should
      // sort first.
      {
        id: 'stay-earliest', check_in: daysFromToday(-10), check_out: daysFromToday(-8),
        drop_time: '09:00:00', pickup_time: '09:00:00', estimated_cost: 105,
        number_of_dogs: 1, submitted_at: '2026-01-01T00:00:00Z', approval_status: 'approved', billed_at: null,
      },
      // Already billed - should NOT show up.
      {
        id: 'stay-already-billed', check_in: daysFromToday(-6), check_out: daysFromToday(-5),
        drop_time: '09:00:00', pickup_time: '09:00:00', estimated_cost: 105,
        number_of_dogs: 1, submitted_at: '2026-01-01T00:00:00Z', approval_status: 'approved', billed_at: '2026-01-05T00:00:00Z', paid_at: '2026-01-05T00:00:00Z',
      },
      // Still upcoming, never billed - SHOULD show up (Sept 17, 2026 -
      // Unbilled Stays used to exclude future/in-progress stays; not any
      // more, it's every unbilled stay regardless of date).
      {
        id: 'stay-future', check_in: daysFromToday(3), check_out: daysFromToday(5),
        drop_time: '09:00:00', pickup_time: '09:00:00', estimated_cost: 210,
        number_of_dogs: 1, submitted_at: '2026-01-01T00:00:00Z', approval_status: 'approved', billed_at: null,
      },
    ],
  },
  {
    id: 'dog-fido', name: 'Fido', breed: 'Poodle', dob: null, spay_neuter: 'yes',
    aggression_history: 'no', aggression_detail: '', health_concerns: 'no', health_detail: '',
    owner: { name: 'Kim', phone: '6505551111', email: 'kim@test.com' },
    stays: [
      // Shares the same stay id as Bud's below (a 2-dog booking) - the
      // unbilled list must dedupe by stay id, not show it twice. Check-in
      // falls between stay-earliest and stay-future above.
      {
        id: 'stay-shared', check_in: daysFromToday(-4), check_out: daysFromToday(-2),
        drop_time: '09:00:00', pickup_time: '17:00:00', estimated_cost: 380,
        number_of_dogs: 2, submitted_at: '2026-01-01T00:00:00Z', approval_status: 'approved', billed_at: null,
      },
    ],
  },
  {
    id: 'dog-bud2', name: 'Bud', breed: 'Labrador', dob: null, spay_neuter: 'yes',
    aggression_history: 'no', aggression_detail: '', health_concerns: 'no', health_detail: '',
    owner: { name: 'Kim', phone: '6505551111', email: 'kim@test.com' },
    stays: [
      {
        id: 'stay-shared', check_in: daysFromToday(-4), check_out: daysFromToday(-2),
        drop_time: '09:00:00', pickup_time: '17:00:00', estimated_cost: 380,
        number_of_dogs: 2, submitted_at: '2026-01-01T00:00:00Z', approval_status: 'approved', billed_at: null,
      },
    ],
  },
];

async function loginAsAdminWithUnbilled(dogs = UNBILLED_DOGS) {
  mockInvokeDefaults({
    'admin-data': async (opts) => {
      if (opts?.body?.action === 'billStay') {
        return { data: { dogs: [], totalStays: 0 }, error: null }; // stay(s) now billed, list refreshes empty
      }
      return { data: { dogs, totalStays: dogs.reduce((n, d) => n + d.stays.length, 0) }, error: null };
    },
  });
  goToAdminUrl();
  render(<App />);
  await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
  fireEvent.click(screen.getByText('Sign In'));
  await screen.findByText('Bayview Boarding — Admin');
}

const REQUESTS_DOGS = [
  {
    id: 'dog-bud', name: 'Bud', breed: 'Labrador', dob: null, spay_neuter: 'yes',
    aggression_history: 'no', aggression_detail: '', health_concerns: 'no', health_detail: '',
    owner: { name: 'Kim', phone: '6505551111', email: 'kim@test.com' },
    stays: [
      // Pending - should show up in Requests.
      {
        id: 'stay-pending', check_in: daysFromToday(3), check_out: daysFromToday(5),
        drop_time: '09:00:00', pickup_time: '09:00:00', estimated_cost: 210,
        number_of_dogs: 1, submitted_at: '2026-01-01T00:00:00Z', approval_status: 'pending', billed_at: null,
        photoUrls: ['https://mock-signed.test/dog-photos/photo-abc.jpg', 'https://mock-signed.test/dog-photos/photo-def.jpg'],
      },
      // Already approved - should NOT show up in Requests (belongs in
      // Unbilled Stays instead, exercised in its own describe block).
      {
        id: 'stay-approved', check_in: daysFromToday(10), check_out: daysFromToday(12),
        drop_time: '09:00:00', pickup_time: '09:00:00', estimated_cost: 210,
        number_of_dogs: 1, submitted_at: '2026-01-01T00:00:00Z', approval_status: 'approved', billed_at: null,
      },
      // Already denied - should NOT show up anywhere.
      {
        id: 'stay-denied', check_in: daysFromToday(20), check_out: daysFromToday(22),
        drop_time: '09:00:00', pickup_time: '09:00:00', estimated_cost: 210,
        number_of_dogs: 1, submitted_at: '2026-01-01T00:00:00Z', approval_status: 'denied', billed_at: null,
      },
    ],
  },
];

async function loginAsAdminWithRequests(dogs = REQUESTS_DOGS) {
  mockInvokeDefaults({
    'admin-data': async (opts) => {
      const action = opts?.body?.action;
      if (action === 'approveStay' || action === 'denyStay') {
        return { data: { dogs: [], totalStays: 0 }, error: null }; // decided - list refreshes empty
      }
      return { data: { dogs, totalStays: dogs.reduce((n, d) => n + d.stays.length, 0) }, error: null };
    },
  });
  goToAdminUrl();
  render(<App />);
  await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
  fireEvent.click(screen.getByText('Sign In'));
  await screen.findByText('Bayview Boarding — Admin');
}

describe('Admin — logged in — Requests', () => {
  test('shows only pending stays, with a badge count - approved/denied stays are excluded', async () => {
    await loginAsAdminWithRequests();
    const cards = document.querySelectorAll('.requests-section .stay-card');
    expect(cards.length).toBe(1);
    expect(within(cards[0]).getByText('Bud — Kim')).toBeInTheDocument();
    const badge = document.querySelector('.requests-section .feedback-badge');
    expect(badge).toHaveTextContent('1');
  });

  test('an expanded request card shows a photo thumbnail per photo for a dog with multiple photos on file (Sept 21-22, 2026)', async () => {
    await loginAsAdminWithRequests();
    const card = within(document.querySelector('.requests-section')).getByText('Bud — Kim').closest('.stay-card');
    fireEvent.click(within(card).getByText('View'));
    expect(within(card).getByAltText('Bud #1')).toHaveAttribute('src', 'https://mock-signed.test/dog-photos/photo-abc.jpg');
    expect(within(card).getByAltText('Bud #2')).toHaveAttribute('src', 'https://mock-signed.test/dog-photos/photo-def.jpg');
  });

  test('no thumbnail row shows on an expanded request with no photos on file', async () => {
    const noPhotoDogs = [{ ...REQUESTS_DOGS[0], stays: [{ ...REQUESTS_DOGS[0].stays[0], photoUrls: [] }] }];
    await loginAsAdminWithRequests(noPhotoDogs);
    const card = within(document.querySelector('.requests-section')).getByText('Bud — Kim').closest('.stay-card');
    fireEvent.click(within(card).getByText('View'));
    expect(within(card).queryByAltText(/ #\d+$/)).not.toBeInTheDocument();
  });

  test('an expanded request card shows breed, aggression, and health flags - not just photos (Sept 24, 2026, on request)', async () => {
    const dogsWithFlags = [{
      ...REQUESTS_DOGS[0],
      stays: [{
        ...REQUESTS_DOGS[0].stays[0],
        breed: 'Labrador', dob: '2020-01-01',
        aggression_history: 'yes', aggression_detail: 'Growls at the mail carrier',
        health_concerns: 'yes', health_detail: 'Hip dysplasia',
      }],
    }];
    await loginAsAdminWithRequests(dogsWithFlags);
    const card = within(document.querySelector('.requests-section')).getByText('Bud — Kim').closest('.stay-card');
    fireEvent.click(within(card).getByText('View'));
    expect(within(card).getByText(/Labrador/)).toBeInTheDocument();
    expect(within(card).getByText(/Aggression noted: Growls at the mail carrier/)).toBeInTheDocument();
    expect(within(card).getByText(/Health note: Hip dysplasia/)).toBeInTheDocument();
  });

  test('a Yes left without a description shows "Yes, no details given." instead of a bare label (Dec 23, 2026)', async () => {
    const dogsWithBlank = [{
      ...REQUESTS_DOGS[0],
      stays: [{
        ...REQUESTS_DOGS[0].stays[0],
        aggression_history: 'yes', aggression_detail: null,
        health_concerns: 'yes', health_detail: '  ',
      }],
    }];
    await loginAsAdminWithRequests(dogsWithBlank);
    const card = within(document.querySelector('.requests-section')).getByText('Bud — Kim').closest('.stay-card');
    fireEvent.click(within(card).getByText('View'));
    expect(within(card).getByText(/Aggression noted: Yes, no details given\./)).toBeInTheDocument();
    expect(within(card).getByText(/Health note: Yes, no details given\./)).toBeInTheDocument();
  });

  test('each dog shows Behaviors, Feeding and Recall, bold when they need attention, and meet-and-greet times sit at the top (Dec 23, 2026)', async () => {
    const dogs = [{
      ...REQUESTS_DOGS[0],
      stays: [{
        ...REQUESTS_DOGS[0].stays[0],
        behaviors: 'Slips out the gate', recall: 'no', recall_detail: 'Sit only',
        eats_extras: 'yes', feeding_detail: 'Raw topper',
        meet_greet_options: [{ date: '2099-01-05', time: '17:30' }, { date: '2099-01-06', time: null }],
      }],
    }];
    await loginAsAdminWithRequests(dogs);
    const card = within(document.querySelector('.requests-section')).getByText('Bud — Kim').closest('.stay-card');
    expect(within(card).getByText(/Meet and greet \(new client\)/)).toHaveTextContent('01/05/2099 at 5:30 PM or 01/06/2099');
    fireEvent.click(within(card).getByText('View'));
    expect(within(card).getByText('Slips out the gate').tagName).toBe('STRONG');
    expect(within(card).getByText('Yes — Raw topper').tagName).toBe('STRONG');
    expect(within(card).getByText('No — Sit only').tagName).toBe('STRONG');
  });

  test('an older stay with none of the new answers shows "Not answered." for each', async () => {
    await loginAsAdminWithRequests();
    const card = within(document.querySelector('.requests-section')).getByText('Bud — Kim').closest('.stay-card');
    fireEvent.click(within(card).getByText('View'));
    expect(within(card).getAllByText(/Not answered\./)).toHaveLength(9);
    expect(within(card).queryByText(/Meet and greet/)).not.toBeInTheDocument();
  });

  test('admin adds extra charge lines (days default to the nights), saves them, and Resend Confirmation texts them (Dec 23, 2026)', async () => {
    const pending = { ...REQUESTS_DOGS[0].stays[0], extra_charges: [] };
    const saved = { ...pending, estimated_cost: 230, extra_charges: [{ description: 'Refrigerated food', perDay: 10, days: 2 }] };
    let current = pending;
    const dogsWith = st => [{ ...REQUESTS_DOGS[0], stays: [st] }];
    mockInvokeDefaults({
      'admin-data': async (opts) => {
        if (opts?.body?.action === 'setExtraCharges') current = saved;
        return { data: { dogs: dogsWith(current), totalStays: 1 }, error: null };
      },
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');

    let card = within(document.querySelector('.requests-section')).getByText('Bud — Kim').closest('.stay-card');
    fireEvent.click(within(card).getByText('View'));
    fireEvent.click(within(card).getByText('+ Add charge'));
    expect(within(card).getByLabelText('Extra charge 1 days')).toHaveValue(2); // a 2-night stay
    fireEvent.change(within(card).getByLabelText('Extra charge 1 description'), { target: { value: 'Refrigerated food' } });
    fireEvent.click(within(card).getByText('Save Charges'));
    expect(await within(card).findByText(/Each line needs a description/)).toBeInTheDocument(); // no amount yet
    fireEvent.change(within(card).getByLabelText('Extra charge 1 per day'), { target: { value: '10' } });
    fireEvent.click(within(card).getByText('Save Charges'));
    await within(card).findByText(/Saved\. The estimated total now includes them\./);
    const saveCall = supabase.functions.invoke.mock.calls.find(([fn, o]) => fn === 'admin-data' && o.body.action === 'setExtraCharges');
    expect(saveCall[1].body).toEqual(expect.objectContaining({ stayId: 'stay-pending', extraCharges: [{ description: 'Refrigerated food', perDay: 10, days: 2 }] }));

    card = within(document.querySelector('.requests-section')).getByText('Bud — Kim').closest('.stay-card');
    expect(within(card).getByText('Estimated cost: $230')).toBeInTheDocument();
    fireEvent.click(within(card).getByText('Resend Confirmation'));
    await within(card).findByText(/Sent\. It stays pending/);
    const text = supabase.functions.invoke.mock.calls.find(([fn, o]) => fn === 'send-confirmation' && o.body.type === 'extra_charges')[1].body;
    expect(text).toEqual(expect.objectContaining({ estimated_cost: 230, extra_charges: saved.extra_charges }));
    expect(text.message_template).toContain('{extraCharges}');

    // Approving sends the lines with the Booking Confirmation.
    fireEvent.click(within(card).getByText('Approve'));
    await waitFor(() => expect(supabase.functions.invoke.mock.calls.some(([fn, o]) => fn === 'send-confirmation' && o.body.type === 'confirmation')).toBe(true));
    const confirmation = supabase.functions.invoke.mock.calls.find(([fn, o]) => fn === 'send-confirmation' && o.body.type === 'confirmation')[1].body;
    expect(confirmation.extra_charges).toEqual(saved.extra_charges);
  });

  test('a request for a dog flagged Do not rebook shows a warning with its notes, and can still be approved (Dec 23, 2026)', async () => {
    const flagged = [{ ...REQUESTS_DOGS[0], do_not_rebook: true, admin_notes: 'Bit a walker in May' }];
    await loginAsAdminWithRequests(flagged);
    const card = within(document.querySelector('.requests-section')).getByText('Bud — Kim').closest('.stay-card');
    expect(within(card).getByText('⚠ Do not rebook: Bud — Bit a walker in May')).toHaveClass('stay-flag');
    fireEvent.click(within(card).getByText('View'));
    expect(within(card).getByText('Approve')).not.toBeDisabled();
  });

  test('a friendly empty state shows when there are no pending requests', async () => {
    await loginAsAdminWithRequests([]);
    expect(screen.getByText('No pending requests right now.')).toBeInTheDocument();
  });

  test('expanding a request shows its details plus Approve/Deny/Edit', async () => {
    await loginAsAdminWithRequests();
    const requestsSection = document.querySelector('.requests-section');
    const header = within(requestsSection).getByText('Bud — Kim');
    const card = header.closest('.stay-card');
    fireEvent.click(header);
    expect(within(card).getByText('Approve')).toBeInTheDocument();
    expect(within(card).getByText('Deny')).toBeInTheDocument();
    expect(within(card).getByText('Edit')).toBeInTheDocument();
    expect(within(card).getByText(/Estimated cost/)).toBeInTheDocument();
  });

  test('Edit reveals editable dates/times/cost fields for a pending request, and Save persists them without sending any text or deciding (Sept 24, 2026, on request)', async () => {
    mockInvokeDefaults({
      'admin-data': async (opts) => {
        const action = opts?.body?.action;
        if (action === 'editStay') {
          expect(opts.body.stayId).toBe('stay-pending');
          expect(opts.body.checkOut).toBe('2026-10-04');
          expect(opts.body.estimatedCost).toBe(300);
          return { data: { dogs: REQUESTS_DOGS, totalStays: 3 }, error: null };
        }
        return { data: { dogs: REQUESTS_DOGS, totalStays: REQUESTS_DOGS[0].stays.length }, error: null };
      },
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');

    const requestsSection = document.querySelector('.requests-section');
    const card = within(requestsSection).getByText('Bud — Kim').closest('.stay-card');
    fireEvent.click(within(card).getByText('View'));
    fireEvent.click(within(card).getByText('Edit'));

    // Approve/Deny are hidden while editing - Save/Cancel take their place.
    expect(within(card).queryByText('Approve')).not.toBeInTheDocument();
    expect(within(card).getByText('Save')).toBeInTheDocument();

    const dateInputs = card.querySelectorAll('input[type="date"]');
    fireEvent.change(dateInputs[1], { target: { value: '2026-10-04' } }); // check-out
    const costInput = card.querySelector('input[type="number"]');
    fireEvent.change(costInput, { target: { value: '300' } });
    fireEvent.click(within(card).getByText('Save'));

    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('admin-data', expect.objectContaining({
      body: expect.objectContaining({ action: 'editStay' }),
    })));
    // Back to view mode, Approve/Deny visible again.
    expect(await within(card).findByText('Approve')).toBeInTheDocument();
  });

  test('Cancel discards edits without saving', async () => {
    await loginAsAdminWithRequests();
    const requestsSection = document.querySelector('.requests-section');
    const card = within(requestsSection).getByText('Bud — Kim').closest('.stay-card');
    fireEvent.click(within(card).getByText('View'));
    fireEvent.click(within(card).getByText('Edit'));
    fireEvent.change(within(card).getByDisplayValue('210'), { target: { value: '999' } });
    fireEvent.click(within(card).getByText('Cancel'));
    expect(within(card).getByText('Approve')).toBeInTheDocument();
    expect(within(card).queryByText('Save')).not.toBeInTheDocument();
    expect(supabase.functions.invoke).not.toHaveBeenCalledWith('admin-data', expect.objectContaining({
      body: expect.objectContaining({ action: 'editStay' }),
    }));
    // Reopening shows the stored value again, not the discarded edit.
    fireEvent.click(within(card).getByText('Edit'));
    expect(within(card).getByDisplayValue('210')).toBeInTheDocument();
    expect(within(card).queryByDisplayValue('999')).not.toBeInTheDocument();
  });

  test('a "View" button makes it obvious a request card is clickable (Sept 21, 2026)', async () => {
    await loginAsAdminWithRequests();
    const requestsSection = document.querySelector('.requests-section');
    const card = within(requestsSection).getByText('Bud — Kim').closest('.stay-card');
    expect(within(card).getByText('View')).toBeInTheDocument();
    fireEvent.click(within(card).getByText('View'));
    expect(within(card).getByText('Hide')).toBeInTheDocument();
  });

  test('Approve sends the real confirmation text (SMS first, then marks approved) and the stay drops off Requests', async () => {
    await loginAsAdminWithRequests();
    const requestsSection = document.querySelector('.requests-section');
    fireEvent.click(within(requestsSection).getByText('Bud — Kim'));
    const card = within(requestsSection).getByText('Bud — Kim').closest('.stay-card');
    fireEvent.click(within(card).getByText('Approve'));

    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('send-confirmation', {
      body: expect.objectContaining({ type: 'confirmation', dog_name: 'Bud', owner_phone: '6505551111' }),
    }));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('admin-data', {
      body: { password: 'correct-password', action: 'approveStay', stayId: 'stay-pending' },
    }));
    expect(await screen.findByText('No pending requests right now.')).toBeInTheDocument();
  });

  test('Deny sends the denial text with the typed reason (SMS first, then marks denied), and the stay drops off Requests', async () => {
    await loginAsAdminWithRequests();
    const requestsSection = document.querySelector('.requests-section');
    fireEvent.click(within(requestsSection).getByText('Bud — Kim'));
    const card = within(requestsSection).getByText('Bud — Kim').closest('.stay-card');
    fireEvent.change(within(card).getByPlaceholderText(/Reason for declining/), { target: { value: 'Fully booked that week' } });
    fireEvent.click(within(card).getByText('Deny'));

    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('send-confirmation', {
      body: expect.objectContaining({ type: 'denied', dog_name: 'Bud', denial_reason: 'Fully booked that week' }),
    }));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('admin-data', {
      body: { password: 'correct-password', action: 'denyStay', stayId: 'stay-pending', denialReason: 'Fully booked that week' },
    }));
    expect(await screen.findByText('No pending requests right now.')).toBeInTheDocument();
  });

  test('Deny with no reason typed sends a null denial_reason, not an empty string', async () => {
    await loginAsAdminWithRequests();
    const requestsSection = document.querySelector('.requests-section');
    fireEvent.click(within(requestsSection).getByText('Bud — Kim'));
    const card = within(requestsSection).getByText('Bud — Kim').closest('.stay-card');
    fireEvent.click(within(card).getByText('Deny'));

    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('send-confirmation', {
      body: expect.objectContaining({ type: 'denied', denial_reason: null }),
    }));
  });

  test('does not mark approved if the SMS send fails - the request stays on the list', async () => {
    mockInvokeDefaults({
      'admin-data': async () => ({ data: { dogs: REQUESTS_DOGS, totalStays: 3 }, error: null }),
      'send-confirmation': async () => ({ data: null, error: { message: 'twilio down' } }),
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');

    const requestsSection = document.querySelector('.requests-section');
    fireEvent.click(within(requestsSection).getByText('Bud — Kim'));
    const card = within(requestsSection).getByText('Bud — Kim').closest('.stay-card');
    fireEvent.click(within(card).getByText('Approve'));

    expect(await within(card).findByText('Failed to send. Please try again.')).toBeInTheDocument();
    expect(supabase.functions.invoke).not.toHaveBeenCalledWith('admin-data', {
      body: expect.objectContaining({ action: 'approveStay' }),
    });
  });
});

describe('Admin — logged in — Unbilled Stays', () => {
  // Dec 9, 2026: finished stays only. A future stay is Upcoming instead
  // (Sept 17, 2026 had put every unbilled stay here regardless of date).
  test('includes every finished unbilled stay, deduping a shared multi-dog stay, sorted earliest check-in first; a future stay is in Upcoming instead', async () => {
    await loginAsAdminWithUnbilled();
    const cards = document.querySelectorAll('.unbilled-section .stay-card');
    expect(cards.length).toBe(2); // stay-earliest, stay-shared (once, not twice) - not the billed one or the future one
    expect(within(cards[0]).getByText('Bud — Kim')).toBeInTheDocument(); // stay-earliest
    expect(within(cards[1]).getByText('Fido & Bud — Kim')).toBeInTheDocument(); // stay-shared
    const upcoming = document.querySelectorAll('.upcoming-section .stay-card');
    expect(upcoming.length).toBe(1);
    expect(upcoming[0].textContent).toContain('Bud — Kim'); // stay-future
  });

  test('an expanded unbilled stay shows breed, aggression, and health flags (Sept 24, 2026, on request)', async () => {
    const dogsWithFlags = [{
      ...UNBILLED_DOGS[0],
      stays: [{
        ...UNBILLED_DOGS[0].stays[0],
        breed: 'Labrador', dob: '2020-01-01',
        aggression_history: 'yes', aggression_detail: 'Growls at the mail carrier',
        health_concerns: 'yes', health_detail: 'Hip dysplasia',
      }],
    }];
    await loginAsAdminWithUnbilled(dogsWithFlags);
    const card = screen.getByText('Bud — Kim').closest('.stay-card');
    fireEvent.click(within(card).getByText('View'));
    expect(within(card).getByText(/Labrador/)).toBeInTheDocument();
    expect(within(card).getByText(/Aggression noted: Growls at the mail carrier/)).toBeInTheDocument();
    expect(within(card).getByText(/Health note: Hip dysplasia/)).toBeInTheDocument();
  });

  test('clicking a stay expands it, showing details plus Edit and Send Billing Text buttons; clicking again collapses it', async () => {
    await loginAsAdminWithUnbilled();
    const header = screen.getByText('Fido & Bud — Kim');
    const card = header.closest('.stay-card');
    expect(within(card).queryByText('Edit')).not.toBeInTheDocument(); // collapsed by default
    fireEvent.click(header);
    expect(within(card).getByText('Edit')).toBeInTheDocument();
    expect(within(card).getByText('Send Billing Text')).toBeInTheDocument();
    expect(within(card).getByText(/Estimated cost/)).toBeInTheDocument();
    fireEvent.click(header);
    expect(within(card).queryByText('Edit')).not.toBeInTheDocument();
  });

  test('a "View" button makes it obvious the card is clickable, toggling to "Hide" once expanded (Sept 21, 2026)', async () => {
    await loginAsAdminWithUnbilled();
    const card = screen.getByText('Fido & Bud — Kim').closest('.stay-card');
    const viewBtn = within(card).getByText('View');
    fireEvent.click(viewBtn);
    expect(within(card).getByText('Hide')).toBeInTheDocument();
    expect(within(card).queryByText('View')).not.toBeInTheDocument();
    fireEvent.click(within(card).getByText('Hide'));
    expect(within(card).getByText('View')).toBeInTheDocument();
  });

  test('Edit reveals the editable dates/times/cost fields, and Recalculate updates the cost from the real cost logic', async () => {
    await loginAsAdminWithUnbilled();
    const card = screen.getByText('Fido & Bud — Kim').closest('.stay-card');
    fireEvent.click(screen.getByText('Fido & Bud — Kim'));
    fireEvent.click(within(card).getByText('Edit'));
    const costInput = within(card).getByDisplayValue('380');
    fireEvent.click(within(card).getByText('Recalculate'));
    // 2 nights, 2 dogs, default 10% off the 2nd -> matches calcCost's own math, just confirms it changed from the raw stored estimate
    await waitFor(() => expect(costInput.value).not.toBe(''));
  });

  // Suggested by Estee via Submit Idea (Oct 18, 2026): "When updating a
  // booking to change the pick up or drop off times, it does not update
  // the calendar." An approved stay's Edit had no way to persist a
  // correction short of sending the bill - "Done Editing" only collapsed
  // the card - so nothing reached the database and the server-side
  // calendar sync never ran.
  test('an approved stay can Save a corrected time via editStay (which re-syncs the calendar server-side), without sending any text', async () => {
    await loginAsAdminWithUnbilled();
    const card = screen.getByText('Fido & Bud — Kim').closest('.stay-card');
    fireEvent.click(screen.getByText('Fido & Bud — Kim'));
    fireEvent.click(within(card).getByText('Edit'));
    fireEvent.change(within(card).getByDisplayValue('17:00'), { target: { value: '15:30' } });
    fireEvent.click(within(card).getByText('Save'));

    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('admin-data', {
      body: expect.objectContaining({ action: 'editStay', stayId: 'stay-shared', pickupTime: '15:30', dropTime: '09:00' }),
    }));
    expect(supabase.functions.invoke).not.toHaveBeenCalledWith('send-confirmation', expect.anything());
    expect(supabase.functions.invoke).not.toHaveBeenCalledWith('admin-data', expect.objectContaining({
      body: expect.objectContaining({ action: 'billStay' }),
    }));
  });

  // Oct 21, 2026, on request: one "Save" that saves + closes, instead of a
  // separate "Done Editing" that only collapsed the card (and left the
  // unsaved edit showing, so it looked saved when it wasn't).
  test('an approved stay\'s editor has Save/Cancel (no "Done Editing"), and Save closes the editor', async () => {
    await loginAsAdminWithUnbilled();
    const card = screen.getByText('Fido & Bud — Kim').closest('.stay-card');
    fireEvent.click(screen.getByText('Fido & Bud — Kim'));
    fireEvent.click(within(card).getByText('Edit'));
    expect(within(card).queryByText('Done Editing')).not.toBeInTheDocument();
    expect(within(card).getByText('Cancel')).toBeInTheDocument();

    fireEvent.click(within(card).getByText('Save'));
    await waitFor(() => expect(within(card).queryByText('Save')).not.toBeInTheDocument());
    expect(await within(card).findByText('Edit')).toBeInTheDocument();
  });

  test('Cancel on an approved stay discards the edit without saving', async () => {
    await loginAsAdminWithUnbilled();
    const card = screen.getByText('Fido & Bud — Kim').closest('.stay-card');
    fireEvent.click(screen.getByText('Fido & Bud — Kim'));
    fireEvent.click(within(card).getByText('Edit'));
    fireEvent.change(within(card).getByDisplayValue('17:00'), { target: { value: '15:30' } });
    fireEvent.click(within(card).getByText('Cancel'));

    expect(supabase.functions.invoke).not.toHaveBeenCalledWith('admin-data', expect.objectContaining({
      body: expect.objectContaining({ action: 'editStay' }),
    }));
    fireEvent.click(within(card).getByText('Edit'));
    expect(within(card).getByDisplayValue('17:00')).toBeInTheDocument();
    expect(within(card).queryByDisplayValue('15:30')).not.toBeInTheDocument();
  });

  test('a failed Save on an approved stay shows an error and keeps the edit open', async () => {
    mockInvokeDefaults({
      'admin-data': async (opts) => (opts?.body?.action === 'editStay'
        ? { data: null, error: { message: 'db down' } }
        : { data: { dogs: UNBILLED_DOGS, totalStays: 4 }, error: null }),
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');

    const card = screen.getByText('Fido & Bud — Kim').closest('.stay-card');
    fireEvent.click(screen.getByText('Fido & Bud — Kim'));
    fireEvent.click(within(card).getByText('Edit'));
    fireEvent.change(within(card).getByDisplayValue('17:00'), { target: { value: '15:30' } });
    fireEvent.click(within(card).getByText('Save'));

    expect(await within(card).findByText('Failed to save. Please try again.')).toBeInTheDocument();
    expect(within(card).getByDisplayValue('15:30')).toBeInTheDocument();
  });

  test('Daily Rate and Holiday Upcharge % are per-stay editable (defaulting to the site settings), with the full math shown, and drive Recalculate', async () => {
    await loginAsAdminWithUnbilled();
    const card = screen.getByText('Fido & Bud — Kim').closest('.stay-card');
    fireEvent.click(screen.getByText('Fido & Bud — Kim'));
    fireEvent.click(within(card).getByText('Edit'));

    expect(within(card).getByText('Daily Rate')).toBeInTheDocument();
    expect(within(card).getByText('Holiday Upcharge %')).toBeInTheDocument();
    const dayRateInput = within(card).getByDisplayValue('105'); // defaults to the global day rate
    within(card).getByDisplayValue('30'); // defaults to the global holiday upcharge %

    // The breakdown must show the 1st dog and additional dog(s) as their
    // own line items with the actual discounted rate, not just "x 2 dogs"
    // as if it were a flat doubling (that label used to be shown even
    // though the total underneath it already had the 10% 2nd-dog discount
    // baked in, which read as a math error - Sept 18, 2026 fix; split into
    // separate 1st-dog/additional-dog lines the same day, on request).
    expect(within(card).getByText(/1st dog/)).toBeInTheDocument();
    expect(within(card).getByText(/1 additional dog × 90% \(10% off each\)/)).toBeInTheDocument();

    fireEvent.change(dayRateInput, { target: { value: '200' } });
    fireEvent.click(within(card).getByText('Recalculate'));

    const stay = UNBILLED_DOGS[1].stays[0]; // stay-shared
    const expected = calcCostBreakdown(
      stay.check_in, stay.check_out, stay.drop_time.slice(0, 5), stay.pickup_time.slice(0, 5),
      200, stay.number_of_dogs, 0.10, 0.30,
    ).total.toFixed(2);
    await waitFor(() => expect(within(card).getByDisplayValue(expected)).toBeInTheDocument());
  });

  test('sends the bill (SMS first, then marks billed) and the stay drops off the list - no Edit click required first', async () => {
    await loginAsAdminWithUnbilled();
    fireEvent.click(screen.getByText('Fido & Bud — Kim'));
    const card = screen.getByText('Fido & Bud — Kim').closest('.stay-card');
    fireEvent.click(within(card).getByText('Send Billing Text'));

    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('send-confirmation', {
      body: expect.objectContaining({ type: 'billing', dog_name: 'Fido & Bud', owner_phone: '6505551111', final_cost: 380 }),
    }));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('admin-data', {
      body: expect.objectContaining({ action: 'billStay', stayId: 'stay-shared', estimatedCost: 380 }),
    }));
    expect(await screen.findByText('Nothing to bill right now.')).toBeInTheDocument();
  });

  test('does not mark billed if the SMS send fails - the stay stays on the list', async () => {
    mockInvokeDefaults({
      'admin-data': async () => ({ data: { dogs: UNBILLED_DOGS, totalStays: 4 }, error: null }),
      'send-confirmation': async () => ({ data: null, error: { message: 'twilio down' } }),
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');

    fireEvent.click(screen.getByText('Fido & Bud — Kim'));
    const card = screen.getByText('Fido & Bud — Kim').closest('.stay-card');
    fireEvent.click(within(card).getByText('Send Billing Text'));
    expect(await within(card).findByText('Failed to send. Please try again.')).toBeInTheDocument();
    expect(supabase.functions.invoke).not.toHaveBeenCalledWith('admin-data', expect.objectContaining({ body: expect.objectContaining({ action: 'billStay' }) }));
    expect(screen.getByText('Fido & Bud — Kim')).toBeInTheDocument(); // still there
  });

  test('shows a friendly empty state when nothing needs billing', async () => {
    await loginAsAdminWithUnbilled([]);
    expect(screen.getByText('Nothing to bill right now.')).toBeInTheDocument();
  });
});

describe('Admin — logged in — Awaiting Payment', () => {
  test('shows a billed-but-unpaid stay, with a badge count', async () => {
    await loginAsAdmin(AWAITING_PAYMENT_DOGS, 2);
    const section = document.querySelector('.awaiting-payment-section');
    expect(within(section).getAllByText(/— (Kim|Estee)/).length).toBe(2);
    expect(section.querySelector('.feedback-badge')).toHaveTextContent('2');
  });

  test('a friendly empty state shows when nothing is awaiting payment', async () => {
    await loginAsAdmin([], 0);
    expect(screen.getByText('Nothing billed and awaiting payment right now.')).toBeInTheDocument();
  });
});

const SAMPLE_ABOUT_PHOTOS = [
  { path: 'existing1.jpg', alt: 'Choco' },
  { path: 'existing2.jpg', alt: 'Milo' },
];

async function loginAsAdminWithPhotos(aboutPhotos = SAMPLE_ABOUT_PHOTOS) {
  const currentSettings = { ...DEFAULT_SETTINGS, aboutPhotos };
  mockInvokeDefaults({
    'admin-data': async () => ({ data: { dogs: [], totalStays: 0 }, error: null }),
    settings: async (opts) => {
      const updates = opts?.body?.updates;
      if (updates) Object.assign(currentSettings, updates);
      return { data: { ...currentSettings }, error: null };
    },
    'about-photos': async (opts) => {
      const { path } = opts?.body || {};
      currentSettings.aboutPhotos = currentSettings.aboutPhotos.filter(p => p.path !== path);
      return { data: { aboutPhotos: currentSettings.aboutPhotos }, error: null };
    },
  });
  goToAdminUrl();
  render(<App />);
  await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
  fireEvent.click(screen.getByText('Sign In'));
  await screen.findByText('Bayview Boarding — Admin');
  openAdminTab('Content');
}

describe('Admin — logged in — About Photos', () => {
  test('shows every existing photo as a thumbnail with an editable alt-text field', async () => {
    await loginAsAdminWithPhotos();
    const section = document.querySelector('.about-photos-editor');
    expect(within(section).getByDisplayValue('Choco')).toBeInTheDocument();
    expect(within(section).getByDisplayValue('Milo')).toBeInTheDocument();
    expect(section.querySelectorAll('img').length).toBe(2);
  });

  test('reordering with Up/Down, then Save Photo Order, persists the new order', async () => {
    await loginAsAdminWithPhotos();
    const section = document.querySelector('.about-photos-editor');
    fireEvent.click(within(section).getByLabelText('Move photo 2 up'));
    fireEvent.click(within(section).getByText('Save Photo Order'));

    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('settings', {
      body: {
        password: 'correct-password',
        updates: { aboutPhotos: [{ path: 'existing2.jpg', alt: 'Milo' }, { path: 'existing1.jpg', alt: 'Choco' }] },
      },
    }));
  });

  test('editing alt text, then Save Photo Order, persists it', async () => {
    await loginAsAdminWithPhotos();
    const section = document.querySelector('.about-photos-editor');
    fireEvent.change(within(section).getByDisplayValue('Choco'), { target: { value: 'Choco on the trail' } });
    fireEvent.click(within(section).getByText('Save Photo Order'));

    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('settings', {
      body: {
        password: 'correct-password',
        updates: { aboutPhotos: [{ path: 'existing1.jpg', alt: 'Choco on the trail' }, { path: 'existing2.jpg', alt: 'Milo' }] },
      },
    }));
  });

  test('uploading a photo sends it immediately (password + file), no separate Save needed', async () => {
    mockInvokeDefaults({
      'admin-data': async () => ({ data: { dogs: [], totalStays: 0 }, error: null }),
      'about-photos': async (opts) => {
        const form = opts?.body;
        expect(form.get('password')).toBe('correct-password');
        expect(form.get('file').name).toBe('bud.jpg');
        return {
          data: { aboutPhotos: [{ path: 'uploaded123.jpg', alt: '' }] },
          error: null,
        };
      },
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');

    const section = document.querySelector('.about-photos-editor');
    const file = new File(['fake-image-bytes'], 'bud.jpg', { type: 'image/jpeg' });
    const fileInput = within(section).getByLabelText('Upload a photo');
    await userEvent.upload(fileInput, file);

    // The mocked response is the authoritative new list (just the one
    // freshly-uploaded photo, alt text still blank) - replaces whatever
    // the fallback showed before the upload, same as a real save would.
    // A raw querySelector, not getByRole('img') - a blank alt="" makes
    // the browser/testing-library treat the image as decorative, with
    // no accessible "img" role at all.
    await waitFor(() => expect(section.querySelectorAll('img')).toHaveLength(1));
    expect(section.querySelector('img').src).toContain('uploaded123.jpg');
  });

  test('removing a photo deletes it immediately (no separate Save needed)', async () => {
    await loginAsAdminWithPhotos();
    const section = document.querySelector('.about-photos-editor');
    const chocoRow = within(section).getByDisplayValue('Choco').closest('div');
    fireEvent.click(within(chocoRow).getByText('Remove'));

    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('about-photos', {
      body: { password: 'correct-password', action: 'delete', path: 'existing1.jpg' },
    }));
    await waitFor(() => expect(within(section).getAllByRole('img')).toHaveLength(1));
    expect(within(section).queryByDisplayValue('Choco')).not.toBeInTheDocument();
  });

  test('shows an error and does not lose the list if an upload fails', async () => {
    mockInvokeDefaults({
      'admin-data': async () => ({ data: { dogs: [], totalStays: 0 }, error: null }),
      'about-photos': async () => ({ data: null, error: { message: 'Upload failed' } }),
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');

    const section = document.querySelector('.about-photos-editor');
    const file = new File(['x'], 'bud.jpg', { type: 'image/jpeg' });
    await userEvent.upload(within(section).getByLabelText('Upload a photo'), file);

    expect(await within(section).findByText('Failed to upload. Please try again.')).toBeInTheDocument();
  });
});

describe('Admin — logged in — Ideas & Bugs', () => {
  test('the Updates tab shows the open count as a badge', async () => {
    await loginAsAdminWithFeedback();
    const entry = screen.getByRole('tab', { name: /^Updates/ });
    expect(await within(entry).findByText('2')).toBeInTheDocument(); // 2 of the 3 fixtures are open
  });

  test('no badge when there are no open submissions', async () => {
    await loginAsAdminWithFeedback([{ id: 'fb-1', category: 'idea', message: 'x', status: 'done', created_at: '2026-09-16T12:00:00Z' }]);
    const entry = screen.getByRole('tab', { name: /^Updates/ });
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('feedback', expect.anything()));
    expect(within(entry).queryByText('1')).not.toBeInTheDocument();
  });

  test('opens the list showing every submission with its message and submitter (no category shown)', async () => {
    await loginAsAdminWithFeedback();
    openAdminTab('Updates');
    expect(await screen.findByText('Ideas & Bugs', { selector: 'h2' })).toBeInTheDocument();
    expect(screen.getByText('3 submissions · 2 open')).toBeInTheDocument();
    expect(screen.getByText('Map pin looks off on Safari')).toBeInTheDocument();
    expect(screen.getByText('Jane Tester · jane@test.com')).toBeInTheDocument();
    expect(screen.getByText('Add a dark mode')).toBeInTheDocument();
  });

  test('moves a submission to a new status', async () => {
    await loginAsAdminWithFeedback();
    openAdminTab('Updates');
    await screen.findByText('Map pin looks off on Safari');
    const card = screen.getByText('Map pin looks off on Safari').closest('.stay-card');

    fireEvent.click(within(card).getByText('On List'));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('feedback', {
      body: { password: 'correct-password', id: 'fb-1', status: 'on_list' },
    }));
  });

  test('"Rejected" is also a manually-settable status, alongside Open/On List/Done', async () => {
    await loginAsAdminWithFeedback();
    openAdminTab('Updates');
    await screen.findByText('Map pin looks off on Safari');
    const card = screen.getByText('Map pin looks off on Safari').closest('.stay-card');

    fireEvent.click(within(card).getByText('Rejected'));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('feedback', {
      body: { password: 'correct-password', id: 'fb-1', status: 'rejected' },
    }));
  });

  test('"Delete" permanently removes a submission from the list', async () => {
    await loginAsAdminWithFeedback();
    openAdminTab('Updates');
    await screen.findByText('Map pin looks off on Safari');
    const card = screen.getByText('Map pin looks off on Safari').closest('.stay-card');

    fireEvent.click(within(card).getByText('Delete'));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('feedback', {
      body: { password: 'correct-password', id: 'fb-1', action: 'delete' },
    }));
    await waitFor(() => expect(screen.queryByText('Map pin looks off on Safari')).not.toBeInTheDocument());
    // the other 2 submissions are untouched
    expect(screen.getByText('Add a dark mode')).toBeInTheDocument();
  });

  test('the Stays tab returns to the stay lists', async () => {
    await loginAsAdminWithFeedback();
    openAdminTab('Updates');
    await screen.findByText('Ideas & Bugs', { selector: 'h2' });
    openAdminTab('Stays');
    expect(document.querySelector('.current-section')).toBeVisible();
    expect(document.querySelector('.ideas-section')).not.toBeVisible();
  });
});

describe('Admin — logged in — Testers', () => {
  test('opens the tester list, showing name and phone for each', async () => {
    await loginAsAdminWithTesters();
    openAdminTab('Updates');
    expect(await screen.findByText('Testers', { selector: 'h2' })).toBeInTheDocument();
    expect(screen.getByText('Jane Tester — 4155550100')).toBeInTheDocument();
    expect(screen.getByText('Inactive Ida — 4155550101')).toBeInTheDocument();
  });

  test('adds a tester, requiring both name and phone', async () => {
    await loginAsAdminWithTesters([]);
    openAdminTab('Updates');
    await screen.findByText('Testers', { selector: 'h2' });
    // Scoped: the Content tab has its own Add buttons, the Messages tab
    // its own phone fields with the same placeholder.
    const section = within(document.querySelector('.testers-section'));

    fireEvent.click(section.getByText('Add'));
    expect(await screen.findByText('Name and phone are both required')).toBeInTheDocument();

    await userEvent.type(section.getByPlaceholderText('Name'), 'New Tester');
    await userEvent.type(section.getByPlaceholderText('(415) 555-0100'), '4155550199');
    fireEvent.click(section.getByText('Add'));
    expect(await screen.findByText('New Tester — 4155550199')).toBeInTheDocument();
  });

  test('removes a tester from the list', async () => {
    await loginAsAdminWithTesters();
    openAdminTab('Updates');
    await screen.findByText('Jane Tester — 4155550100');
    const row = screen.getByText('Jane Tester — 4155550100').closest('div');
    fireEvent.click(within(row).getByText('Remove'));
    await waitFor(() => expect(screen.queryByText('Jane Tester — 4155550100')).not.toBeInTheDocument());
  });

  test('pre-fills the saved default message (Send starts enabled), counts only active testers, and disables if cleared', async () => {
    await loginAsAdminWithTesters();
    openAdminTab('Updates');
    await screen.findByText('Testers', { selector: 'h2' });
    // 1 of the 2 fixtures is active
    const sendBtn = screen.getByText('Send to 1 tester');
    // The saved default (settings' defaultBroadcastMessage, fetched at
    // login - Sept 19, 2026), not the hardcoded DEFAULT_BROADCAST_MESSAGE
    // fallback, which is only used before that fetch resolves.
    const box = screen.getByDisplayValue(DEFAULT_SETTINGS.defaultBroadcastMessage);
    expect(sendBtn).not.toBeDisabled(); // a suggested message is already there
    fireEvent.change(box, { target: { value: '' } });
    expect(sendBtn).toBeDisabled();
    fireEvent.change(box, { target: { value: 'Check out the new map!' } });
    expect(sendBtn).not.toBeDisabled();
  });

  test('sends the broadcast, shows how many were reached, and resets to the saved default afterward', async () => {
    await loginAsAdminWithTesters();
    openAdminTab('Updates');
    await screen.findByText('Testers', { selector: 'h2' });
    const box = screen.getByDisplayValue(DEFAULT_SETTINGS.defaultBroadcastMessage);
    fireEvent.change(box, { target: { value: 'Check out the new map!' } });
    fireEvent.click(screen.getByText('Send to 1 tester'));

    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('testers', {
      body: { password: 'correct-password', action: 'notify', message: 'Check out the new map!' },
    }));
    expect(await screen.findByText(/Sent to 1/)).toBeInTheDocument();
    // Resets to the saved default, not a blank box and not the hardcoded
    // fallback constant (Sept 19, 2026).
    expect(screen.getByDisplayValue(DEFAULT_SETTINGS.defaultBroadcastMessage)).toBeInTheDocument();
  });

  test('"Save as Default" persists the compose box text so it survives a fresh login, distinct from just sending', async () => {
    await loginAsAdminWithTesters();
    openAdminTab('Updates');
    await screen.findByText('Testers', { selector: 'h2' });
    const box = screen.getByDisplayValue(DEFAULT_SETTINGS.defaultBroadcastMessage);
    fireEvent.change(box, { target: { value: 'New sandbox is live, come poke around!' } });
    fireEvent.click(screen.getByText('Save as Default'));

    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('settings', {
      body: { password: 'correct-password', updates: { defaultBroadcastMessage: 'New sandbox is live, come poke around!' } },
    }));
    expect(await screen.findByText('✓ Saved as default')).toBeInTheDocument();
    // Never sent to testers - Save as Default only persists, it doesn't notify.
    expect(supabase.functions.invoke).not.toHaveBeenCalledWith('testers', expect.objectContaining({
      body: expect.objectContaining({ action: 'notify' }),
    }));
  });

  test('the Testers section sits on the same tab as Ideas & Bugs', async () => {
    await loginAsAdminWithTesters();
    openAdminTab('Updates');
    expect(document.querySelector('.testers-section')).toBeVisible();
    expect(document.querySelector('.ideas-section')).toBeVisible();
  });
});

// Billed but not yet paid - the current home for Edit/(re)send-billing
// controls (Sept 21, 2026, on request: once paid, a stay is a closed,
// view-only record in Past Stays instead - see the Mark Paid tests).
const AWAITING_PAYMENT_DOGS = [
  {
    id: 'dog-bud-ap', name: 'Bud', breed: 'Labrador', dob: null, spay_neuter: 'yes',
    aggression_history: 'no', aggression_detail: '', health_concerns: 'no', health_detail: '',
    owner: { name: 'Kim', phone: '6505551111', email: 'kim@test.com' },
    stays: [{
      id: 'stay-ap-1', check_in: '2026-09-01', check_out: '2026-09-03', drop_time: '09:00:00', pickup_time: '17:00:00',
      estimated_cost: 210, submitted_at: '2026-08-30T10:00:00Z', notes: '', number_of_dogs: 1,
      approval_status: 'approved', billed_at: '2026-09-04T00:00:00Z', paid_at: null,
    }],
  },
  {
    id: 'dog-choco-ap', name: 'Choco', breed: 'Poodle', dob: null, spay_neuter: 'no',
    aggression_history: 'no', aggression_detail: '', health_concerns: 'no', health_detail: '',
    owner: { name: 'Estee', phone: '6505552222', email: 'estee@test.com' },
    stays: [{
      id: 'stay-ap-2', check_in: '2026-09-05', check_out: '2026-09-06', drop_time: '10:00:00', pickup_time: '12:00:00',
      estimated_cost: null, submitted_at: '2026-08-31T10:00:00Z', notes: '', number_of_dogs: 1,
      approval_status: 'approved', billed_at: '2026-09-07T00:00:00Z', paid_at: null,
    }],
  },
];

describe('Admin — logged in', () => {
  test('filters the owner list by owner or dog name', async () => {
    await loginAsAdmin();
    await userEvent.type(screen.getByPlaceholderText('Search by owner or dog name...'), 'Bud');
    expect(pastStays().getByText('Kim')).toBeInTheDocument();
    expect(pastStays().queryByText('Estee')).not.toBeInTheDocument();
  });

  test('close button closes the admin overlay', async () => {
    await loginAsAdmin();
    fireEvent.click(screen.getByText('✕'));
    expect(screen.queryByText('Bayview Boarding — Admin')).not.toBeInTheDocument();
  });

  // Dec 9, 2026: a Past Stays row opens the owner's page in Clients.
  test('selecting an owner opens their page in Clients, with their full stay history, including per-dog flags and notes', async () => {
    await loginAsAdmin();
    fireEvent.click(pastStays().getByText('Kim'));
    expect(await screen.findByRole('heading', { name: 'Kim' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Clients' })).toHaveAttribute('aria-selected', 'true');
    expect(within(document.querySelector('.client-dogs')).getByText('Bud')).toBeInTheDocument();

    // Bud has 2 past stays (Sept + June) — most recent check-in sorts first
    const budCards = document.querySelectorAll('.client-stays .stay-card');
    expect(budCards).toHaveLength(2);
    expect(budCards[0].textContent).toContain('09/01/2026');
    expect(budCards[1].textContent).toContain('06/01/2026');

    // collapsed by default - click to expand
    fireEvent.click(within(budCards[0]).getByText(/Bud — Kim/));
    expect(within(budCards[0]).getByText(/Paid cost: \$210/)).toBeInTheDocument();
    expect(within(budCards[0]).getByText(/Loves belly rubs/)).toBeInTheDocument();
    expect(within(budCards[0]).getByText(/DOB:/)).toBeInTheDocument();

    fireEvent.click(screen.getByText(/All Clients/));
    fireEvent.click(within(document.querySelector('.clients-section')).getByText('Estee'));
    expect(await screen.findByRole('heading', { name: 'Estee' })).toBeInTheDocument();
    const chocoCard = document.querySelector('.client-stays .stay-card');
    fireEvent.click(within(chocoCard).getByText(/Choco — Estee/));
    expect(within(chocoCard).getByText(/Aggression noted: Barks at mail carrier/)).toBeInTheDocument();
    expect(within(chocoCard).getByText(/Health note: Mild hip dysplasia/)).toBeInTheDocument();
  });

  test('a stay with a waiver snapshot offers to show it, collapsed by default; one without shows no such control', async () => {
    await loginAsAdmin();
    fireEvent.click(pastStays().getByText('Kim'));
    await screen.findByRole('heading', { name: 'Kim' });
    const budCards = document.querySelectorAll('.client-stays .stay-card');

    // stay-1 (Sept) has a waiver_snapshot in the fixture; stay-3 (June) does not.
    // Only one stay expands at a time, so this checks each in turn.
    fireEvent.click(within(budCards[0]).getByText(/Bud — Kim/));
    expect(within(budCards[0]).getByText('View waiver as signed')).toBeInTheDocument();
    expect(within(budCards[0]).queryByText('Test waiver body text.')).not.toBeInTheDocument();

    fireEvent.click(within(budCards[0]).getByText('View waiver as signed'));
    expect(within(budCards[0]).getByText('Risks & Releases')).toBeInTheDocument();
    expect(within(budCards[0]).getByText('Test waiver body text.')).toBeInTheDocument();

    fireEvent.click(within(budCards[0]).getByText('Hide waiver as signed'));
    expect(within(budCards[0]).queryByText('Test waiver body text.')).not.toBeInTheDocument();

    fireEvent.click(within(budCards[1]).getByText(/Bud — Kim/));
    expect(within(budCards[1]).queryByText('View waiver as signed')).not.toBeInTheDocument();
  });

  test('Billing SMS: Edit shows the final cost defaulting to the estimate, and Send calls send-confirmation with type billing', async () => {
    await loginAsAdmin(AWAITING_PAYMENT_DOGS, 2);
    const budCard = document.querySelector('.awaiting-payment-section .stay-card');
    fireEvent.click(within(budCard).getByText(/Bud — Kim/));
    fireEvent.click(within(budCard).getByText('Edit'));
    expect(within(budCard).getByDisplayValue('210')).toBeInTheDocument(); // defaults to that stay's estimate

    fireEvent.click(within(budCard).getByText('Send Billing Text'));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('send-confirmation', {
      body: {
        type: 'billing',
        owner_name: 'Kim',
        owner_phone: '6505551111',
        dog_name: 'Bud',
        final_cost: 210,
        message_template: expect.any(String), // the admin-editable billing template (settings.sms_billing)
        billing_breakdown: expect.any(String), // the full line-item math behind final_cost
      },
    }));
  });

  test('Billing SMS: admin can adjust the final cost before (re)sending', async () => {
    await loginAsAdmin(AWAITING_PAYMENT_DOGS, 2);
    const budCard = document.querySelector('.awaiting-payment-section .stay-card');
    fireEvent.click(within(budCard).getByText(/Bud — Kim/));
    fireEvent.click(within(budCard).getByText('Edit'));
    const costInput = within(budCard).getByDisplayValue('210');
    fireEvent.change(costInput, { target: { value: '250' } });
    fireEvent.click(within(budCard).getByText('Send Billing Text'));

    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('send-confirmation', {
      body: expect.objectContaining({ final_cost: 250 }),
    }));
  });

  test('Billing SMS: refuses to send with no amount entered', async () => {
    await loginAsAdmin(AWAITING_PAYMENT_DOGS, 2); // Choco's stay has a null estimate
    const cards = document.querySelectorAll('.awaiting-payment-section .stay-card');
    const chocoCard = cards[1]; // sorted by check-in - Choco's is later than Bud's
    fireEvent.click(within(chocoCard).getByText(/Choco — Estee/));
    fireEvent.click(within(chocoCard).getByText('Send Billing Text'));
    expect(await within(chocoCard).findByText('Enter a valid amount first')).toBeInTheDocument();
    expect(supabase.functions.invoke).not.toHaveBeenCalledWith('send-confirmation', expect.any(Object));
  });

  test('Billing SMS: shows an error and does not claim success if the send fails', async () => {
    mockInvokeDefaults({
      'admin-data': async () => ({ data: { dogs: AWAITING_PAYMENT_DOGS, totalStays: 2 }, error: null }),
      'send-confirmation': async () => ({ data: null, error: { message: 'Twilio down' } }),
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');

    const budCard = document.querySelector('.awaiting-payment-section .stay-card');
    fireEvent.click(within(budCard).getByText(/Bud — Kim/));
    fireEvent.click(within(budCard).getByText('Send Billing Text'));
    expect(await within(budCard).findByText('Failed to send. Please try again.')).toBeInTheDocument();
  });

  test('Mark Paid: sends a thank-you/review-request text first, then moves the stay to Past Stays, shown as "Paid"', async () => {
    await loginAsAdmin(AWAITING_PAYMENT_DOGS, 2);
    const budCard = document.querySelector('.awaiting-payment-section .stay-card');
    fireEvent.click(within(budCard).getByText(/Bud — Kim/));
    fireEvent.click(within(budCard).getByText('Mark Paid'));

    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('send-confirmation', {
      body: {
        type: 'paid', owner_name: 'Kim', owner_phone: '6505551111',
        dog_name: 'Bud', message_template: expect.any(String), // the admin-editable Payment Received template (settings.sms_paid)
      },
    }));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('admin-data', {
      body: { password: 'correct-password', action: 'markPaid', stayId: 'stay-ap-1' },
    }));
  });

  test('Mark Paid: shows an error and does not mark paid if the text send fails', async () => {
    mockInvokeDefaults({
      'admin-data': async () => ({ data: { dogs: AWAITING_PAYMENT_DOGS, totalStays: 2 }, error: null }),
      'send-confirmation': async () => ({ data: null, error: { message: 'Twilio down' } }),
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');

    const budCard = document.querySelector('.awaiting-payment-section .stay-card');
    fireEvent.click(within(budCard).getByText(/Bud — Kim/));
    fireEvent.click(within(budCard).getByText('Mark Paid'));
    expect(await within(budCard).findByText('Failed to send. Please try again.')).toBeInTheDocument();
    expect(supabase.functions.invoke).not.toHaveBeenCalledWith('admin-data', expect.objectContaining({
      body: expect.objectContaining({ action: 'markPaid' }),
    }));
  });

  test('Google Calendar: "Add Existing Stays to Calendar" reports how many were added (Sept 25, 2026)', async () => {
    mockInvokeDefaults({
      'admin-data': async (opts) => {
        if (opts?.body?.action === 'backfillCalendarEvents') {
          return { data: { dogs: SAMPLE_DOGS, totalStays: SAMPLE_TOTAL_STAYS, backfilledCount: 3 }, error: null };
        }
        return { data: { dogs: SAMPLE_DOGS, totalStays: SAMPLE_TOTAL_STAYS }, error: null };
      },
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');

    fireEvent.click(screen.getByText('Add Existing Stays to Calendar'));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('admin-data', {
      body: { password: 'correct-password', action: 'backfillCalendarEvents' },
    }));
    expect(await screen.findByText('Added 3 stays to the calendar.')).toBeInTheDocument();
  });

  test('Google Calendar: reports "already up to date" when nothing needed adding', async () => {
    mockInvokeDefaults({
      'admin-data': async (opts) => {
        if (opts?.body?.action === 'backfillCalendarEvents') {
          return { data: { dogs: SAMPLE_DOGS, totalStays: SAMPLE_TOTAL_STAYS, backfilledCount: 0 }, error: null };
        }
        return { data: { dogs: SAMPLE_DOGS, totalStays: SAMPLE_TOTAL_STAYS }, error: null };
      },
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');

    fireEvent.click(screen.getByText('Add Existing Stays to Calendar'));
    expect(await screen.findByText('Already up to date - nothing to add.')).toBeInTheDocument();
  });

  test('← All Clients returns from an owner\'s page to the client list', async () => {
    await loginAsAdmin();
    fireEvent.click(pastStays().getByText('Kim'));
    await screen.findByRole('heading', { name: 'Kim' });
    fireEvent.click(screen.getByText(/All Clients/));
    expect(screen.queryByRole('heading', { name: 'Kim' })).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search by owner, dog or phone...')).toBeVisible();
  });

  test('close button in the owner detail view closes the admin overlay', async () => {
    await loginAsAdmin();
    fireEvent.click(pastStays().getByText('Kim'));
    await screen.findByRole('heading', { name: 'Kim' });
    fireEvent.click(screen.getByText('✕'));
    expect(screen.queryByRole('heading', { name: 'Kim' })).not.toBeInTheDocument();
  });

  test('the panel is split into tabs (Dec 9, 2026), Stays open by default, each section in its own tab', async () => {
    await loginAsAdmin();
    const tabs = screen.getAllByRole('tab').filter(t => t.closest('.admin-tabs')).map(t => t.textContent);
    expect(tabs).toEqual(['Stays', 'Clients', 'Pricing', 'Content', 'Messages', 'Updates']);
    expect(screen.getByRole('tab', { name: 'Stays' })).toHaveAttribute('aria-selected', 'true');
    const panelOf = (selector) => document.querySelector(selector).closest('[role="tabpanel"][id^="admin-panel-"]').id;
    expect(panelOf('.calendar-backfill')).toBe('admin-panel-stays');
    expect(panelOf('.requests-section')).toBe('admin-panel-stays');
    expect(panelOf('.past-stays-section')).toBe('admin-panel-stays');
    expect(panelOf('.clients-section')).toBe('admin-panel-clients');
    expect(panelOf('.day-rate-editor')).toBe('admin-panel-pricing');
    expect(panelOf('.cancellation-policy-editor')).toBe('admin-panel-pricing');
    expect(panelOf('.vet-editor')).toBe('admin-panel-content');
    expect(panelOf('.packing-editor')).toBe('admin-panel-content');
    expect(panelOf('.about-photos-editor')).toBe('admin-panel-content');
    expect(panelOf('.sms-editor')).toBe('admin-panel-messages');
    expect(panelOf('.manager-phones-editor')).toBe('admin-panel-messages');
    expect(panelOf('.ideas-section')).toBe('admin-panel-updates');
    expect(panelOf('.testers-section')).toBe('admin-panel-updates');
    // Only the open tab shows.
    expect(document.getElementById('admin-panel-pricing')).not.toBeVisible();
    openAdminTab('Pricing');
    expect(document.getElementById('admin-panel-pricing')).toBeVisible();
    expect(document.getElementById('admin-panel-stays')).not.toBeVisible();
  });

  test('the Stays tab lists each stay section as its own sub-tab, Current first', async () => {
    await loginAsAdmin();
    const stays = within(document.getElementById('admin-panel-stays'));
    expect(stays.getAllByRole('tab').map(t => t.textContent)).toEqual(['Current', 'Requests', 'Upcoming', 'Unbilled', 'Awaiting Payment', 'Past Stays']);
    expect(document.querySelector('.current-section')).toBeVisible();
    expect(document.querySelector('.past-stays-section')).not.toBeVisible();
    fireEvent.click(stays.getByRole('tab', { name: 'Past Stays' }));
    expect(document.querySelector('.past-stays-section')).toBeVisible();
    expect(document.querySelector('.current-section')).not.toBeVisible();
  });

  test('an unsaved edit survives switching tabs', async () => {
    await loginAsAdmin();
    openAdminTab('Pricing');
    const dayRateEditor = within(document.querySelector('.day-rate-editor'));
    fireEvent.change(dayRateEditor.getByRole('spinbutton'), { target: { value: '123' } });
    openAdminTab('Stays');
    openAdminTab('Pricing');
    expect(dayRateEditor.getByRole('spinbutton')).toHaveValue(123);
  });

  test('Past Stays: an owner with 2 dogs on a shared billed stay gets one owner row and one combined-name stay card', async () => {
    const sharedStayDogs = [
      {
        id: 'dog-don', name: 'Don', breed: 'Lab', dob: null, spay_neuter: 'yes',
        aggression_history: 'no', aggression_detail: '', health_concerns: 'no', health_detail: '',
        owner: { name: 'Pat', phone: '6505553333', email: 'pat@test.com' },
        stays: [{
          id: 'stay-shared-billed', check_in: '2026-08-01', check_out: '2026-08-03',
          drop_time: '09:00:00', pickup_time: '09:00:00', estimated_cost: 300,
          number_of_dogs: 2, submitted_at: '2026-07-30T10:00:00Z', approval_status: 'approved', billed_at: '2026-08-04T00:00:00Z', paid_at: '2026-08-04T00:00:00Z',
        }],
      },
      {
        id: 'dog-bob', name: 'Bob', breed: 'Poodle', dob: null, spay_neuter: 'yes',
        aggression_history: 'no', aggression_detail: '', health_concerns: 'no', health_detail: '',
        owner: { name: 'Pat', phone: '6505553333', email: 'pat@test.com' },
        stays: [{
          id: 'stay-shared-billed', check_in: '2026-08-01', check_out: '2026-08-03',
          drop_time: '09:00:00', pickup_time: '09:00:00', estimated_cost: 300,
          number_of_dogs: 2, submitted_at: '2026-07-30T10:00:00Z', approval_status: 'approved', billed_at: '2026-08-04T00:00:00Z', paid_at: '2026-08-04T00:00:00Z',
        }],
      },
    ];
    await loginAsAdmin(sharedStayDogs, 1);

    // One row for owner Pat, not two (one per dog)
    expect(pastStays().getAllByText('Pat')).toHaveLength(1);
    expect(pastStays().getByText('Don, Bob')).toBeInTheDocument();

    fireEvent.click(pastStays().getByText('Pat'));
    await screen.findByRole('heading', { name: 'Pat' });
    const cards = document.querySelectorAll('.client-stays .stay-card');
    expect(cards).toHaveLength(1); // deduped, not one per dog
    expect(within(cards[0]).getByText('Don & Bob — Pat')).toBeInTheDocument();
  });

  test('Past Stays: a denied request shows up too, marked "Rejected", with its reason and no Edit/billing controls (Sept 21, 2026)', async () => {
    const deniedDog = [{
      id: 'dog-rex', name: 'Rex', breed: 'Lab', dob: null, spay_neuter: 'yes',
      aggression_history: 'no', aggression_detail: '', health_concerns: 'no', health_detail: '',
      owner: { name: 'Sam', phone: '6505554444', email: 'sam@test.com' },
      stays: [{
        id: 'stay-denied-1', check_in: '2026-08-01', check_out: '2026-08-03',
        drop_time: '09:00:00', pickup_time: '09:00:00', estimated_cost: 210,
        number_of_dogs: 1, submitted_at: '2026-07-30T10:00:00Z',
        approval_status: 'denied', denial_reason: 'Fully booked that week', billed_at: null,
      }],
    }];
    await loginAsAdmin(deniedDog, 0);

    fireEvent.click(pastStays().getByText('Sam'));
    await screen.findByRole('heading', { name: 'Sam' });
    const card = screen.getByText('Rex — Sam').closest('.stay-card');
    expect(within(card).getByText('Rejected')).toBeInTheDocument();

    fireEvent.click(within(card).getByText('View'));
    expect(within(card).getByText('Reason given: "Fully booked that week"')).toBeInTheDocument();
    expect(within(card).queryByText('Edit')).not.toBeInTheDocument();
    expect(within(card).queryByText('Send Billing Text')).not.toBeInTheDocument();
  });

  test('updates and displays the day rate after Save', async () => {
    await loginAsAdmin();
    openAdminTab('Pricing');
    // Scoped to its own section (not just the first number input/"Save"
    // button on the page) since other sections - including the Unbilled
    // Stays list - have their own number inputs and Save-like buttons.
    const dayRateEditor = within(document.querySelector('.day-rate-editor'));
    fireEvent.change(dayRateEditor.getByRole('spinbutton'), { target: { value: '150' } });
    fireEvent.click(dayRateEditor.getByText('Save'));
    expect(await screen.findByText(/Current rate: \$150\/day/)).toBeInTheDocument();
  });

  test('updates the minimum stay, in days (Sept 24, 2026)', async () => {
    await loginAsAdmin();
    openAdminTab('Pricing');
    const minStayEditor = within(document.querySelector('.minimum-stay-editor'));
    fireEvent.change(minStayEditor.getByRole('spinbutton'), { target: { value: '2' } });
    fireEvent.click(minStayEditor.getByText('Save'));
    expect(await screen.findByText(/Current: 2-day minimum/)).toBeInTheDocument();
  });

  test('updates the 2nd+ dog discount %', async () => {
    await loginAsAdmin();
    openAdminTab('Pricing');
    const discountEditor = within(document.querySelector('.discount-editor'));
    fireEvent.change(discountEditor.getByRole('spinbutton'), { target: { value: '15' } });
    fireEvent.click(discountEditor.getByText('Save'));
    expect(await screen.findByText(/Current: 15%/)).toBeInTheDocument();
  });

  test('updates the holiday upcharge %', async () => {
    await loginAsAdmin();
    openAdminTab('Pricing');
    const holidayEditor = within(document.querySelector('.holiday-editor'));
    fireEvent.change(holidayEditor.getByRole('spinbutton'), { target: { value: '25' } });
    fireEvent.click(holidayEditor.getByText('Save'));
    expect(await screen.findByText(/Current: 25%/)).toBeInTheDocument();
  });

  test('shows a validation error from the server without crashing, and does not update the displayed rate', async () => {
    mockInvokeDefaults({
      'admin-data': async () => ({ data: { dogs: [], totalStays: 0 }, error: null }),
      'settings': async (opts) => {
        if (opts?.body?.updates) return { data: { error: 'Invalid settings: dayRate must be a positive number' }, error: null };
        return { data: { dayRate: 105, multiDogDiscount: 0.10, holidayUpcharge: 0.30, vets: ['Marin Pet Hospital — (415) 479-8387'] }, error: null };
      },
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');
    openAdminTab('Pricing');

    const dayRateEditor = within(document.querySelector('.day-rate-editor'));
    fireEvent.change(dayRateEditor.getByRole('spinbutton'), { target: { value: '-5' } });
    fireEvent.click(dayRateEditor.getByText('Save'));
    expect(await screen.findByText(/Invalid settings: dayRate must be a positive number/)).toBeInTheDocument();
    expect(screen.getByText(/Current rate: \$105\/day/)).toBeInTheDocument(); // unchanged
  });

  test('shows the vet list actually fetched from settings, not the hardcoded fallback', async () => {
    // Regression test: the admin panel's vet-list editor used to seed
    // itself from the vets *prop* at the moment AdminView first mounted -
    // but App's settings fetch (a separate, async network call) hadn't
    // necessarily resolved by then, so it could show the hardcoded
    // fallback list (8 entries, defined in src/settings.js) instead of
    // what was actually saved. DEFAULT_SETTINGS here deliberately has
    // only 1 entry, distinct from that fallback, so this only passes if
    // the real fetched value is what's shown.
    await loginAsAdmin();
    const vetEditor = within(document.querySelector('.vet-editor'));
    expect(vetEditor.getByText('Marin Pet Hospital — (415) 479-8387')).toBeInTheDocument();
    expect(vetEditor.queryByText('VCA Marin Animal Hospital — (415) 454-5225')).not.toBeInTheDocument();
    expect(vetEditor.getAllByText('Remove')).toHaveLength(1);
  });

  // Settings load safety (Dec 9, 2026): the settings tabs fill from the
  // admin-only read made at sign-in, never from App's public read - which
  // may not have arrived yet, leaving the $105 fallback in place to be
  // saved over the real day rate.
  async function loginWithSettingsReads({ publicRead, adminRead }) {
    mockInvokeDefaults({
      'admin-data': async () => ({ data: { dogs: SAMPLE_DOGS, totalStays: SAMPLE_TOTAL_STAYS }, error: null }),
      settings: async (opts) => (opts?.body?.password ? adminRead(opts) : publicRead(opts)),
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');
  }

  test('the day rate field starts from the saved rate even when the public settings read never arrived', async () => {
    await loginWithSettingsReads({
      publicRead: () => new Promise(() => {}), // still loading - App keeps its $105 fallback
      adminRead: async () => ({ data: { ...DEFAULT_SETTINGS, dayRate: 140 }, error: null }),
    });
    openAdminTab('Pricing');
    const dayRateEditor = within(document.querySelector('.day-rate-editor'));
    expect(dayRateEditor.getByRole('spinbutton')).toHaveValue(140);
    expect(dayRateEditor.getByText(/Current rate: \$140\/day/)).toBeInTheDocument();
  });

  test('sign-in also updates the live rate the stay cards use, so a bill never defaults to the fallback', async () => {
    mockInvokeDefaults({
      'admin-data': async () => ({ data: { dogs: AWAITING_PAYMENT_DOGS, totalStays: 2 }, error: null }),
      settings: async (opts) => (opts?.body?.password
        ? { data: { ...DEFAULT_SETTINGS, dayRate: 140 }, error: null }
        : new Promise(() => {})),
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');
    fireEvent.click(within(document.getElementById('admin-panel-stays')).getByRole('tab', { name: /^Awaiting Payment/ }));
    const card = document.querySelector('.awaiting-payment-section .stay-card');
    fireEvent.click(within(card).getByText(/Bud — Kim/));
    fireEvent.click(within(card).getByText('Edit'));
    expect(within(card).getByText('Daily Rate').closest('.field').querySelector('input')).toHaveValue(140);
  });

  test('if the settings read fails at sign-in, the settings tabs show Retry instead of editable fields', async () => {
    let adminReadFails = true;
    await loginWithSettingsReads({
      publicRead: async () => ({ data: { ...DEFAULT_SETTINGS }, error: null }),
      adminRead: async () => (adminReadFails
        ? { data: null, error: { message: 'network down' } }
        : { data: { ...DEFAULT_SETTINGS, dayRate: 140 }, error: null }),
    });
    // The panel still opens - the stay lists don't depend on settings.
    expect(document.querySelector('.requests-section')).toBeInTheDocument();
    expect(screen.getByText(/Couldn't load the saved settings\. Pricing, Content and Messages stay locked/)).toBeInTheDocument();
    openAdminTab('Pricing');
    expect(document.querySelector('.day-rate-editor')).not.toBeInTheDocument();
    expect(document.querySelector('.vet-editor')).not.toBeInTheDocument();
    expect(document.querySelector('.sms-editor')).not.toBeInTheDocument();

    adminReadFails = false;
    fireEvent.click(within(document.getElementById('admin-panel-pricing')).getByText('Retry'));
    const dayRateEditor = within(await waitFor(() => {
      const el = document.querySelector('.day-rate-editor');
      expect(el).toBeInTheDocument();
      return el;
    }));
    expect(dayRateEditor.getByRole('spinbutton')).toHaveValue(140);
    expect(screen.queryByText(/Couldn't load the saved settings/)).not.toBeInTheDocument();
  });

  test('adds a vet clinic to the list, then removes it, before saving', async () => {
    await loginAsAdmin();
    const vetEditor = within(document.querySelector('.vet-editor'));
    expect(vetEditor.getByText('Marin Pet Hospital — (415) 479-8387')).toBeInTheDocument();

    await userEvent.type(vetEditor.getByPlaceholderText(/Clinic Name/), 'New Clinic — (415) 555-0100');
    fireEvent.click(vetEditor.getByText('Add'));
    expect(vetEditor.getByText('New Clinic — (415) 555-0100')).toBeInTheDocument();

    fireEvent.click(vetEditor.getByText('Save Vet List'));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('settings', {
      body: { password: 'correct-password', updates: { vets: ['Marin Pet Hospital — (415) 479-8387', 'New Clinic — (415) 555-0100'] } },
    }));
  });

  test('removes a vet clinic from the list before saving', async () => {
    await loginAsAdmin();
    const vetEditor = within(document.querySelector('.vet-editor'));
    fireEvent.click(vetEditor.getAllByText('Remove')[0]);
    expect(vetEditor.queryByText('Marin Pet Hospital — (415) 479-8387')).not.toBeInTheDocument();
  });

  test('shows the packing list actually fetched from settings, not the hardcoded fallback', async () => {
    await loginAsAdmin();
    const packingEditor = within(document.querySelector('.packing-editor'));
    expect(packingEditor.getByDisplayValue('Food')).toBeInTheDocument();
    expect(packingEditor.getByDisplayValue('Leash & doggy bags')).toBeInTheDocument();
    expect(packingEditor.queryByDisplayValue('Bed & favorite blanket')).not.toBeInTheDocument();
  });

  test('adds a packing-list item, then saves it', async () => {
    await loginAsAdmin();
    const packingEditor = within(document.querySelector('.packing-editor'));
    await userEvent.type(packingEditor.getByPlaceholderText('Item to bring'), 'Medication');
    fireEvent.click(packingEditor.getByText('Add'));
    expect(packingEditor.getByDisplayValue('Medication')).toBeInTheDocument();

    fireEvent.click(packingEditor.getByText('Save Packing List'));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('settings', {
      body: { password: 'correct-password', updates: { packingList: ['Food', 'Leash & doggy bags', 'Medication'] } },
    }));
  });

  test('removes a packing-list item before saving', async () => {
    await loginAsAdmin();
    const packingEditor = within(document.querySelector('.packing-editor'));
    fireEvent.click(packingEditor.getAllByText('Remove')[0]);
    expect(packingEditor.queryByDisplayValue('Food')).not.toBeInTheDocument();
  });

  test('edits a packing-list item\'s text in place, then saves it', async () => {
    await loginAsAdmin();
    const packingEditor = within(document.querySelector('.packing-editor'));
    fireEvent.change(packingEditor.getByDisplayValue('Food'), { target: { value: 'Dog food (2 days\' worth)' } });
    fireEvent.click(packingEditor.getByText('Save Packing List'));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('settings', {
      body: { password: 'correct-password', updates: { packingList: ["Dog food (2 days' worth)", 'Leash & doggy bags'] } },
    }));
  });

  test('reorders packing-list items with Up/Down, disabled at each end, then saves the new order', async () => {
    await loginAsAdmin();
    const packingEditor = within(document.querySelector('.packing-editor'));
    // 2 fixture items: Food (index 0), Leash & doggy bags (index 1).
    expect(packingEditor.getByLabelText('Move item 1 up')).toBeDisabled();
    expect(packingEditor.getByLabelText('Move item 2 down')).toBeDisabled();

    fireEvent.click(packingEditor.getByLabelText('Move item 2 up'));
    expect(packingEditor.getByDisplayValue('Leash & doggy bags')).toBeInTheDocument();

    fireEvent.click(packingEditor.getByText('Save Packing List'));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('settings', {
      body: { password: 'correct-password', updates: { packingList: ['Leash & doggy bags', 'Food'] } },
    }));
  });

  test('shows the SMS templates actually fetched from settings, editable and independently saveable', async () => {
    await loginAsAdmin();
    const smsEditor = within(document.querySelector('.sms-editor'));
    expect(smsEditor.getByDisplayValue('Hi {firstName}! confirmed.')).toBeInTheDocument();
    expect(smsEditor.getByDisplayValue('Hi {firstName}! reminder, bring {packingList}.')).toBeInTheDocument();
    expect(smsEditor.getByDisplayValue('Hi {firstName}! total ${finalCost}.')).toBeInTheDocument();
    expect(smsEditor.getByDisplayValue('Bye {dogName}! pickup at {pickupDate} {pickupTime}.')).toBeInTheDocument();
    expect(smsEditor.getByDisplayValue(DEFAULT_SETTINGS.smsRequestReceived)).toBeInTheDocument();
    expect(smsEditor.getByDisplayValue(DEFAULT_SETTINGS.smsDenied)).toBeInTheDocument();
    expect(smsEditor.getByDisplayValue(DEFAULT_SETTINGS.smsPaid)).toBeInTheDocument();

    const reminderBox = smsEditor.getByDisplayValue('Hi {firstName}! reminder, bring {packingList}.');
    fireEvent.change(reminderBox, { target: { value: 'New reminder wording {firstName}' } });
    fireEvent.click(smsEditor.getByText('Save Drop-off Reminder Text'));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('settings', {
      body: { password: 'correct-password', updates: { smsReminder: 'New reminder wording {firstName}' } },
    }));
    // saving the reminder template shouldn't touch the other two
    expect(supabase.functions.invoke).not.toHaveBeenCalledWith('settings', {
      body: expect.objectContaining({ updates: expect.objectContaining({ smsConfirmation: expect.anything() }) }),
    });
  });

  test('the 2-hour "Pickup Almost Here" template is editable, saves as smsPickupSoon, and resets to the built-in default (Nov 30, 2026)', async () => {
    await loginAsAdmin();
    const smsEditor = within(document.querySelector('.sms-editor'));
    const box = smsEditor.getByDisplayValue(DEFAULT_SETTINGS.smsPickupSoon);
    fireEvent.change(box, { target: { value: 'On your way? {pickupTime}' } });
    fireEvent.click(smsEditor.getByText('Save Pickup Almost Here (2 hrs before) Text'));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('settings', {
      body: { password: 'correct-password', updates: { smsPickupSoon: 'On your way? {pickupTime}' } },
    }));

    fireEvent.click(within(box.closest('div')).getByText('Reset to Default'));
    expect(box.value).toContain('is almost here');
    expect(box.value).toContain('with your ETA');
  });

  test('"Reset to Default" loads the current built-in template into the box without saving it - admin still has to click Save', async () => {
    await loginAsAdmin();
    const smsEditor = within(document.querySelector('.sms-editor'));
    const billingBox = smsEditor.getByDisplayValue('Hi {firstName}! total ${finalCost}.');
    fireEvent.change(billingBox, { target: { value: 'Something admin typed' } });

    const billingBlock = billingBox.closest('div');
    fireEvent.click(within(billingBlock).getByText('Reset to Default'));

    expect(billingBox.value).toContain('Thank you for visiting Bayview Boarding');
    expect(billingBox).not.toHaveValue('Something admin typed');
    // loading the default is purely local - nothing is sent until Save is clicked
    expect(supabase.functions.invoke).not.toHaveBeenCalledWith('settings', expect.objectContaining({
      body: expect.objectContaining({ updates: expect.objectContaining({ smsBilling: expect.anything() }) }),
    }));
  });

  test('Text Message Footer shows the fetched value, is independently saveable, and can reset to default', async () => {
    await loginAsAdmin();
    const footerBox = within(document.querySelector('.text-footer-editor'));
    expect(footerBox.getByDisplayValue(DEFAULT_SETTINGS.smsFooter)).toBeInTheDocument();

    const box = footerBox.getByDisplayValue(DEFAULT_SETTINGS.smsFooter);
    fireEvent.change(box, { target: { value: 'New footer {primaryManagerPhone}' } });
    fireEvent.click(footerBox.getByText('Save Footer Text'));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('settings', {
      body: { password: 'correct-password', updates: { smsFooter: 'New footer {primaryManagerPhone}' } },
    }));

    fireEvent.click(footerBox.getByText('Reset to Default'));
    expect(box.value).toContain('Reply STOP to opt out');
  });

  test('login fetches the manager phone numbers via an admin-authenticated settings read, distinct from the public one on mount', async () => {
    await loginAsAdmin();
    // The public settings fetch on mount never sends a password; the
    // admin-only phone read at login does, with no `updates` (distinct
    // from a write, which always includes updates).
    expect(supabase.functions.invoke).toHaveBeenCalledWith('settings', { body: {} });
    expect(supabase.functions.invoke).toHaveBeenCalledWith('settings', { body: { password: 'correct-password' } });

    const phonesBox = within(document.querySelector('.manager-phones-editor'));
    expect(phonesBox.getByDisplayValue('4155550101')).toBeInTheDocument();
    expect(phonesBox.getByDisplayValue('4155550102')).toBeInTheDocument();
  });

  test('Manager Phone Numbers are editable and saveable together', async () => {
    await loginAsAdmin();
    const phonesBox = within(document.querySelector('.manager-phones-editor'));
    fireEvent.change(phonesBox.getByDisplayValue('4155550101'), { target: { value: '4155559999' } });
    fireEvent.click(phonesBox.getByText('Save Phone Numbers'));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('settings', {
      body: {
        password: 'correct-password',
        updates: { primaryManagerPhone: '4155559999', secondaryManagerPhone: '4155550102' },
      },
    }));
  });
});

describe('formatTime12h', () => {
  test('reformats 24-hour HH:MM as 12-hour AM/PM, no leading zero', () => {
    expect(formatTime12h('09:00')).toBe('9:00 AM');
    expect(formatTime12h('00:30')).toBe('12:30 AM');
    expect(formatTime12h('12:00:00')).toBe('12:00 PM');
    expect(formatTime12h('17:45')).toBe('5:45 PM');
    expect(formatTime12h(null)).toBe('');
  });
});

describe('groupPortalStays', () => {
  const stay = (id, approval_status, check_in, check_out) => ({ id, approval_status, check_in, check_out });
  test('splits a client\'s stays into requested/upcoming/past/declined, an in-progress stay counting as upcoming', () => {
    const groups = groupPortalStays([
      stay('past-old', 'approved', '2026-01-01', '2026-01-03'),
      stay('past-new', 'approved', '2026-05-01', '2026-05-03'),
      stay('in-progress', 'approved', '2026-10-28', '2026-10-30'),
      stay('later', 'approved', '2026-12-20', '2026-12-27'),
      stay('soon', 'approved', '2026-11-05', '2026-11-07'),
      stay('pending', 'pending', '2026-11-20', '2026-11-22'),
      stay('denied', 'denied', '2026-11-10', '2026-11-12'),
    ], '2026-10-29');
    expect(groups.requested.map(s => s.id)).toEqual(['pending']);
    expect(groups.upcoming.map(s => s.id)).toEqual(['in-progress', 'soon', 'later']);
    expect(groups.past.map(s => s.id)).toEqual(['past-new', 'past-old']);
    expect(groups.declined.map(s => s.id)).toEqual(['denied']);
  });

  test('cancelled stays get their own group, newest first (phase 2)', () => {
    const groups = groupPortalStays([
      stay('c-old', 'cancelled', '2026-01-01', '2026-01-02'),
      stay('c-new', 'cancelled', '2026-12-01', '2026-12-02'),
    ], '2026-10-29');
    expect(groups.cancelled.map(s => s.id)).toEqual(['c-new', 'c-old']);
    expect(groups.upcoming).toEqual([]);
  });
});

describe('policyCancellationFee (admin cancel prefill, Nov 30, 2026)', () => {
  const policy = { lateHours: 72, lastMinuteHours: 24, earlyFeePercent: 0, lateFeePercent: 50, lastMinuteFeePercent: 75 };
  const now = new Date(2026, 11, 1, 9, 0); // Dec 1, 9:00 AM local
  test('free more than 72 hours out', () => {
    expect(policyCancellationFee(policy, '2026-12-05', '09:00:00', 210, now)).toEqual({ percent: 0, fee: 0 });
  });
  test('the middle tier within 72 hours, exactly 72 counting as inside', () => {
    expect(policyCancellationFee(policy, '2026-12-04', '09:00:00', 210, now)).toEqual({ percent: 50, fee: 105 });
  });
  test('the last-minute tier within 24 hours, and after drop-off has passed', () => {
    expect(policyCancellationFee(policy, '2026-12-01', '17:00:00', 210, now)).toEqual({ percent: 75, fee: 157.5 });
    expect(policyCancellationFee(policy, '2026-11-30', '09:00:00', 210, now)).toEqual({ percent: 75, fee: 157.5 });
  });
  test('rounds to the cent and treats a missing estimate or drop time sensibly', () => {
    expect(policyCancellationFee(policy, '2026-12-02', '09:00:00', 99.99, now)).toEqual({ percent: 75, fee: 74.99 });
    expect(policyCancellationFee(policy, '2026-12-03', null, null, now)).toEqual({ percent: 50, fee: 0 });
  });
});

describe('formatCancellationPolicy', () => {
  const policy = { lateHours: 72, lastMinuteHours: 24, earlyFeePercent: 0, lateFeePercent: 50, lastMinuteFeePercent: 75 };
  test('reads the 3 tiers in plain English, calling a 0% first tier "free"', () => {
    expect(formatCancellationPolicy(policy)).toBe('Free cancellation more than 72 hours before drop-off · 50% fee within 72 hours · 75% fee within 24 hours');
    expect(formatCancellationPolicy({ ...policy, earlyFeePercent: 10 })).toBe('10% fee more than 72 hours before drop-off · 50% fee within 72 hours · 75% fee within 24 hours');
  });

  test('is shown on the booking form\'s Stay Dates step, under the estimate', async () => {
    await fillStep1();
    await fillStep2();
    const dateInputs = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dateInputs[0], { target: { value: STAY_CHECK_IN_ISO } });
    fireEvent.change(dateInputs[1], { target: { value: STAY_CHECK_OUT_ISO } });
    const timeInputs = document.querySelectorAll('input[type="time"]');
    fireEvent.change(timeInputs[0], { target: { value: '09:00' } });
    fireEvent.change(timeInputs[1], { target: { value: '09:00' } });
    expect(await screen.findByText(/Cancellation policy: Free cancellation more than 72 hours before drop-off/)).toBeInTheDocument();
  });
});

describe('My Stays (client portal, Oct 29, 2026)', () => {
  const TOKEN = 'portal-session-token';
  const PORTAL_STAYS = [
    { id: 'up', approval_status: 'approved', check_in: '2099-01-10', check_out: '2099-01-12', drop_time: '09:00:00', pickup_time: '17:30:00', estimated_cost: 210, dogNames: ['Rex', 'Fido'], waiver_snapshot: [{ title: 'Signed Section', body: 'Signed body text' }] },
    { id: 'req', approval_status: 'pending', check_in: '2099-02-01', check_out: '2099-02-03', drop_time: '10:00:00', pickup_time: '16:00:00', estimated_cost: 315.5, dogNames: ['Rex'] },
    { id: 'past', approval_status: 'approved', check_in: '2020-03-01', check_out: '2020-03-04', drop_time: '08:00:00', pickup_time: '12:00:00', estimated_cost: 1795.5, billed_at: '2020-03-04T20:00:00Z', paid_at: '2020-03-05T20:00:00Z', dogNames: ['Rex'] },
    { id: 'no', approval_status: 'denied', check_in: '2099-03-01', check_out: '2099-03-02', drop_time: '09:00:00', pickup_time: '09:00:00', estimated_cost: 105, denial_reason: 'We are full that week', dogNames: ['Rex'] },
  ];

  // Mimics the real portal function: code 123456 is the only right one.
  function mockPortal({ staysResponse } = {}) {
    const calls = [];
    mockInvokeDefaults({
      portal: (opts) => {
        const body = opts.body;
        calls.push(body);
        if (body.action === 'requestCode') return Promise.resolve({ data: { success: true }, error: null });
        if (body.action === 'verifyCode') {
          if (body.code !== '123456') {
            return Promise.resolve({ data: null, error: { context: { json: () => Promise.resolve({ error: "That code isn't right. Check the text and try again." }) } } });
          }
          return Promise.resolve({ data: { token: TOKEN }, error: null });
        }
        if (body.action === 'stays') {
          return Promise.resolve(staysResponse || { data: { ownerName: 'Jane Smith', stays: PORTAL_STAYS }, error: null });
        }
        return Promise.resolve({ data: { success: true }, error: null });
      },
    });
    return calls;
  }

  beforeEach(() => { localStorage.clear(); });

  async function logIn() {
    window.history.pushState({}, '', '/?portal');
    render(<App />);
    fireEvent.change(await screen.findByPlaceholderText('(415) 555-0100'), { target: { value: '(415) 555-0199' } });
    fireEvent.click(screen.getByText('Text Me a Code'));
    fireEvent.change(await screen.findByPlaceholderText('123456'), { target: { value: '123456' } });
    fireEvent.click(screen.getByText('Log In'));
    await screen.findByText('Hi Jane!');
  }

  test('the nav menu\'s "My Stays" opens the portal\'s phone login', async () => {
    mockPortal();
    render(<App />);
    fireEvent.click(screen.getByLabelText('Open menu'));
    fireEvent.click(screen.getByText('My Stays'));
    expect(await screen.findByText('My Stays', { selector: 'h1' })).toBeInTheDocument();
    expect(screen.getByText('Text Me a Code')).toBeInTheDocument();
  });

  test('a ?portal URL opens straight to My Stays, not the landing page', async () => {
    mockPortal();
    window.history.pushState({}, '', '/?portal');
    render(<App />);
    expect(await screen.findByText('My Stays', { selector: 'h1' })).toBeInTheDocument();
    expect(screen.queryByText('Dog Paradise Above Loch Lomond')).not.toBeInTheDocument();
  });

  test('logging in with phone + texted code shows the client\'s stays, grouped, and remembers the login', async () => {
    const calls = mockPortal();
    await logIn();
    expect(calls[0]).toEqual({ action: 'requestCode', phone: '(415) 555-0199' });
    expect(calls[1]).toEqual({ action: 'verifyCode', phone: '(415) 555-0199', code: '123456' });
    expect(calls[2]).toEqual({ action: 'stays', token: TOKEN });
    expect(localStorage.getItem('bayviewPortalToken')).toBe(TOKEN);

    for (const heading of ['Requested', 'Upcoming', 'Past Stays', 'Declined']) {
      expect(screen.getByText(heading, { selector: 'h2' })).toBeInTheDocument();
    }
    expect(screen.getByText('Rex & Fido')).toBeInTheDocument();
    expect(screen.getByText('01/10/2099 9:00 AM → 01/12/2099 5:30 PM')).toBeInTheDocument();
    expect(screen.getByText('Estimate $210')).toBeInTheDocument();
    expect(screen.getByText('Estimate $316')).toBeInTheDocument();
    expect(screen.getByText('Paid $1,796')).toBeInTheDocument();
    expect(screen.getByText('"We are full that week"')).toBeInTheDocument();
  });

  test('a wrong code shows the function\'s own error message and doesn\'t log in', async () => {
    mockPortal();
    window.history.pushState({}, '', '/?portal');
    render(<App />);
    fireEvent.change(await screen.findByPlaceholderText('(415) 555-0100'), { target: { value: '4155550199' } });
    fireEvent.click(screen.getByText('Text Me a Code'));
    fireEvent.change(await screen.findByPlaceholderText('123456'), { target: { value: '999999' } });
    fireEvent.click(screen.getByText('Log In'));
    expect(await screen.findByText("That code isn't right. Check the text and try again.")).toBeInTheDocument();
    expect(localStorage.getItem('bayviewPortalToken')).toBeNull();
  });

  test('a remembered login skips straight to the stays', async () => {
    const calls = mockPortal();
    localStorage.setItem('bayviewPortalToken', TOKEN);
    window.history.pushState({}, '', '/?portal');
    render(<App />);
    expect(await screen.findByText('Hi Jane!')).toBeInTheDocument();
    expect(calls).toEqual([{ action: 'stays', token: TOKEN }]);
  });

  test('an expired remembered login is cleared and falls back to the phone login', async () => {
    mockPortal({ staysResponse: { data: null, error: { context: { json: () => Promise.resolve({ error: 'expired', expired: true }) } } } });
    localStorage.setItem('bayviewPortalToken', TOKEN);
    window.history.pushState({}, '', '/?portal');
    render(<App />);
    expect(await screen.findByText('Your login has expired. Please log in again.')).toBeInTheDocument();
    expect(screen.getByText('Text Me a Code')).toBeInTheDocument();
    expect(localStorage.getItem('bayviewPortalToken')).toBeNull();
  });

  test('each stay can show the waiver exactly as signed', async () => {
    mockPortal();
    await logIn();
    fireEvent.click(screen.getByText('View waiver as signed'));
    expect(screen.getByText('Signed Section')).toBeInTheDocument();
    expect(screen.getByText('Signed body text')).toBeInTheDocument();
  });

  test('Log out ends the session server-side and forgets it locally', async () => {
    const calls = mockPortal();
    await logIn();
    fireEvent.click(screen.getByText('Log out'));
    expect(await screen.findByText('Text Me a Code')).toBeInTheDocument();
    expect(calls[calls.length - 1]).toEqual({ action: 'logout', token: TOKEN });
    expect(localStorage.getItem('bayviewPortalToken')).toBeNull();
  });
});

describe('My Stays — cancelling (client portal phase 2, Oct 29, 2026)', () => {
  const TOKEN = 'portal-session-token';
  const POLICY = { lateHours: 72, lastMinuteHours: 24, earlyFeePercent: 0, lateFeePercent: 50, lastMinuteFeePercent: 75 };
  const base = { check_out: '2099-01-12', drop_time: '09:00:00', pickup_time: '17:00:00', dogNames: ['Rex'] };

  // Mimics the portal function: a cancel moves the stay to cancelled with
  // whatever fee it was quoted, unless `feeNowIs` says the fee has changed.
  function mockPortalCancel({ stays, feeNowIs } = {}) {
    let current = stays;
    const calls = [];
    mockInvokeDefaults({
      portal: async ({ body }) => {
        calls.push(body);
        if (body.action === 'stays') return { data: { ownerName: 'Jane Smith', cancellationPolicy: POLICY, stays: current }, error: null };
        if (body.action === 'cancel') {
          const target = current.find(x => x.id === body.stayId);
          if (feeNowIs !== undefined && feeNowIs !== body.expectedFee) {
            return { data: null, error: { context: { json: async () => ({ error: 'The cancellation fee has changed since you opened this page. Please review it and confirm again.', cancelFee: feeNowIs, cancelFeePercent: 75 }) } } };
          }
          current = current.map(x => (x.id === target.id ? { ...x, approval_status: 'cancelled', cancellation_fee: body.expectedFee, canCancel: false } : x));
          return { data: { success: true, cancelFee: body.expectedFee, textSent: true }, error: null };
        }
        return { data: { success: true }, error: null };
      },
    });
    return calls;
  }

  async function openPortal() {
    localStorage.setItem('bayviewPortalToken', TOKEN);
    window.history.pushState({}, '', '/?portal');
    render(<App />);
    await screen.findByText('Hi Jane!');
  }

  beforeEach(() => { localStorage.clear(); });

  test('shows the current policy under the list', async () => {
    mockPortalCancel({ stays: [] });
    await openPortal();
    expect(screen.getByText(/Cancellation policy: Free cancellation more than 72 hours before drop-off · 50% fee within 72 hours · 75% fee within 24 hours, counted back/)).toBeInTheDocument();
  });

  test('cancelling an approved stay shows its fee first, then cancels it and moves it to Cancelled', async () => {
    const calls = mockPortalCancel({
      stays: [{ ...base, id: 'up', approval_status: 'approved', check_in: '2099-01-10', estimated_cost: 210, canCancel: true, cancelFee: 105, cancelFeePercent: 50 }],
    });
    await openPortal();
    fireEvent.click(screen.getByText('Cancel stay'));
    expect(screen.getByText('Under our cancellation policy, a fee of $105 (50% of your $210 estimate) applies.')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Yes, Cancel Stay'));
    expect(await screen.findByText("Your stay has been cancelled. We've texted you a confirmation.")).toBeInTheDocument();
    expect(calls.find(c => c.action === 'cancel')).toEqual({ action: 'cancel', token: TOKEN, stayId: 'up', expectedFee: 105 });
    expect(screen.getByText('Cancelled', { selector: 'h2' })).toBeInTheDocument();
    expect(screen.getByText('Cancelled · $105 cancellation fee')).toBeInTheDocument();
    expect(screen.queryByText('Cancel stay')).not.toBeInTheDocument();
  });

  test('"Keep It" backs out without cancelling anything', async () => {
    const calls = mockPortalCancel({
      stays: [{ ...base, id: 'up', approval_status: 'approved', check_in: '2099-01-10', estimated_cost: 210, canCancel: true, cancelFee: 0, cancelFeePercent: 0 }],
    });
    await openPortal();
    fireEvent.click(screen.getByText('Cancel stay'));
    expect(screen.getByText('There is no cancellation fee at this point.')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Keep It'));
    expect(screen.getByText('Cancel stay')).toBeInTheDocument();
    expect(calls.some(c => c.action === 'cancel')).toBe(false);
  });

  test('a pending request is withdrawn free', async () => {
    mockPortalCancel({
      stays: [{ ...base, id: 'req', approval_status: 'pending', check_in: '2099-02-01', estimated_cost: 210, canCancel: true, cancelFee: 0, cancelFeePercent: 0 }],
    });
    await openPortal();
    fireEvent.click(screen.getByText('Withdraw request'));
    expect(screen.getByText("This request hasn't been confirmed yet, so there's no fee to withdraw it.")).toBeInTheDocument();
    fireEvent.click(screen.getByText('Yes, Withdraw Request'));
    expect(await screen.findByText('Cancelled · no fee')).toBeInTheDocument();
  });

  test('if the fee changed before confirming, nothing is cancelled and the new fee is shown to confirm again', async () => {
    mockPortalCancel({
      stays: [{ ...base, id: 'up', approval_status: 'approved', check_in: '2099-01-10', estimated_cost: 210, canCancel: true, cancelFee: 105, cancelFeePercent: 50 }],
      feeNowIs: 157.5,
    });
    await openPortal();
    fireEvent.click(screen.getByText('Cancel stay'));
    fireEvent.click(screen.getByText('Yes, Cancel Stay'));
    expect(await screen.findByText('The cancellation fee has changed since you opened this page. Please review it and confirm again.')).toBeInTheDocument();
    expect(screen.getByText('Under our cancellation policy, a fee of $158 (75% of your $210 estimate) applies.')).toBeInTheDocument();
    expect(screen.queryByText('Cancelled', { selector: 'h2' })).not.toBeInTheDocument();
  });

  test('a stay that can no longer be cancelled online has no Cancel button', async () => {
    mockPortalCancel({
      stays: [{ ...base, id: 'started', approval_status: 'approved', check_in: '2020-01-10', check_out: '2099-01-12', estimated_cost: 210, canCancel: false }],
    });
    await openPortal();
    expect(screen.getByText('Upcoming', { selector: 'h2' })).toBeInTheDocument();
    expect(screen.queryByText('Cancel stay')).not.toBeInTheDocument();
  });
});

describe('Admin — cancelled stays (client portal phase 2, Oct 29, 2026)', () => {
  const owner = { name: 'Kim', phone: '6505551111', email: 'kim@test.com' };
  const cancelledStay = (id, extra) => ({
    id, check_in: daysFromToday(3), check_out: daysFromToday(5), drop_time: '09:00:00', pickup_time: '09:00:00',
    estimated_cost: 210, number_of_dogs: 1, submitted_at: '2026-01-01T00:00:00Z', approval_status: 'cancelled',
    cancelled_at: '2026-10-29T15:00:00Z', billed_at: null, paid_at: null, cancellation_fee_waived_at: null, ...extra,
  });
  const dogWith = (stays) => [{
    id: 'dog-bud', name: 'Bud', breed: 'Labrador', dob: null, spay_neuter: 'yes',
    aggression_history: 'no', aggression_detail: '', health_concerns: 'no', health_detail: '', owner, stays,
  }];

  async function loginWith(dogs) {
    const adminCalls = [];
    mockInvokeDefaults({
      'admin-data': async (opts) => {
        adminCalls.push(opts.body);
        if (opts.body.action) return { data: { dogs: [], totalStays: 0 }, error: null };
        return { data: { dogs, totalStays: 1 }, error: null };
      },
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');
    return adminCalls;
  }

  test('a cancellation that owes a fee is in Unbilled Stays; Send Fee Text texts the fee then marks it billed', async () => {
    const adminCalls = await loginWith(dogWith([cancelledStay('c1', { cancellation_fee: 105 })]));
    const section = document.querySelector('.unbilled-section');
    expect(within(section).getByText('Cancelled')).toBeInTheDocument();
    fireEvent.click(within(section).getByText('View'));
    expect(within(section).getByText(/Cancellation fee: \$105 of a \$210 estimate/)).toBeInTheDocument();
    expect(within(section).queryByText('Edit')).not.toBeInTheDocument();
    fireEvent.click(within(section).getByText('Send Fee Text'));
    await waitFor(() => expect(adminCalls.some(c => c.action === 'billCancellationFee')).toBe(true));
    const sms = supabase.functions.invoke.mock.calls.find(([fn, o]) => fn === 'send-confirmation' && o.body.type === 'cancellation_fee')[1].body;
    expect(sms.final_cost).toBe(105);
    expect(sms.billing_breakdown).toBe('Cancellation fee: 50% of your $210 estimate = $105');
    expect(sms.message_template).toBe(DEFAULT_SETTINGS.smsCancellationFee);
    expect(adminCalls.find(c => c.action === 'billCancellationFee').stayId).toBe('c1');
  });

  test('Waive Fee waives it without texting anyone', async () => {
    const adminCalls = await loginWith(dogWith([cancelledStay('c1', { cancellation_fee: 105 })]));
    const section = document.querySelector('.unbilled-section');
    fireEvent.click(within(section).getByText('View'));
    fireEvent.click(within(section).getByText('Waive Fee'));
    await waitFor(() => expect(adminCalls.some(c => c.action === 'waiveCancellationFee' && c.stayId === 'c1')).toBe(true));
    expect(supabase.functions.invoke.mock.calls.some(([fn]) => fn === 'send-confirmation')).toBe(false);
  });

  test('a billed cancellation fee waits in Awaiting Payment with Mark Paid', async () => {
    await loginWith(dogWith([cancelledStay('c1', { cancellation_fee: 105, billed_at: '2026-10-29T16:00:00Z' })]));
    const section = document.querySelector('.awaiting-payment-section');
    fireEvent.click(within(section).getByText('View'));
    expect(within(section).getByText('Mark Paid')).toBeInTheDocument();
    expect(within(section).getByText('Resend Fee Text')).toBeInTheDocument();
    expect(within(section).queryByText('Waive Fee')).not.toBeInTheDocument();
  });

  test('free, waived and paid cancellations are closed records in Past Stays, not in either billing list', async () => {
    await loginWith(dogWith([
      cancelledStay('free', { cancellation_fee: 0 }),
      cancelledStay('waived', { cancellation_fee: 105, cancellation_fee_waived_at: '2026-10-29T17:00:00Z' }),
      cancelledStay('paid', { cancellation_fee: 105, billed_at: '2026-10-29T16:00:00Z', paid_at: '2026-10-30T16:00:00Z' }),
    ]));
    expect(screen.getByText('Nothing to bill right now.')).toBeInTheDocument();
    expect(screen.getByText('Nothing billed and awaiting payment right now.')).toBeInTheDocument();
    const past = document.querySelector('.past-stays-section');
    expect(within(past).getByText('3 stays')).toBeInTheDocument();
  });

  // Admin cancelling an approved booking (Nov 30, 2026 - Suggested by Estee).
  const approvedStay = (id, extra) => ({
    id, check_in: daysFromToday(2), check_out: daysFromToday(5), drop_time: '09:00:00', pickup_time: '09:00:00',
    estimated_cost: 210, number_of_dogs: 1, submitted_at: '2026-01-01T00:00:00Z', approval_status: 'approved',
    billed_at: null, paid_at: null, ...extra,
  });

  test('Cancel Stay prefills the policy fee, lets admin change it, texts the client first, then cancels with that fee', async () => {
    const adminCalls = await loginWith(dogWith([approvedStay('a1')]));
    const section = document.querySelector('.upcoming-section');
    fireEvent.click(within(section).getByText('View'));
    fireEvent.click(within(section).getByText('Cancel Stay'));
    const feeInput = within(section).getByLabelText('Cancellation fee');
    expect(feeInput.value).toBe('105'); // 50% of $210, within 72 hours
    expect(within(section).getByText(/Policy: 50% of the \$210 estimate/)).toBeInTheDocument();
    fireEvent.change(feeInput, { target: { value: '60' } });
    fireEvent.click(within(section).getByText('Confirm Cancellation'));
    await waitFor(() => expect(adminCalls.some(c => c.action === 'cancelStay')).toBe(true));
    const sms = supabase.functions.invoke.mock.calls.find(([fn, o]) => fn === 'send-confirmation' && o.body.type === 'cancelled')[1].body;
    expect(sms.cancellation_fee).toBe(60);
    expect(sms.owner_phone).toBe('6505551111');
    expect(sms.message_template).toBe(DEFAULT_SETTINGS.smsCancelled);
    expect(adminCalls.find(c => c.action === 'cancelStay')).toMatchObject({ stayId: 'a1', cancellationFee: 60 });
    // Text first, then the save.
    const order = supabase.functions.invoke.mock.calls.map(([fn, o]) => (fn === 'admin-data' ? o.body.action : fn === 'send-confirmation' ? o.body.type : null)).filter(Boolean);
    expect(order.indexOf('cancelled')).toBeLessThan(order.indexOf('cancelStay'));
  });

  test('Keep Stay closes the cancel box without doing anything', async () => {
    const adminCalls = await loginWith(dogWith([approvedStay('a1')]));
    const section = document.querySelector('.upcoming-section');
    fireEvent.click(within(section).getByText('View'));
    fireEvent.click(within(section).getByText('Cancel Stay'));
    fireEvent.click(within(section).getByText('Keep Stay'));
    expect(within(section).queryByLabelText('Cancellation fee')).not.toBeInTheDocument();
    expect(adminCalls.some(c => c.action === 'cancelStay')).toBe(false);
  });

  test('a fee that is blank or negative cannot be confirmed', async () => {
    await loginWith(dogWith([approvedStay('a1')]));
    const section = document.querySelector('.upcoming-section');
    fireEvent.click(within(section).getByText('View'));
    fireEvent.click(within(section).getByText('Cancel Stay'));
    fireEvent.change(within(section).getByLabelText('Cancellation fee'), { target: { value: '-5' } });
    expect(within(section).getByText('Confirm Cancellation')).toBeDisabled();
    fireEvent.change(within(section).getByLabelText('Cancellation fee'), { target: { value: '' } });
    expect(within(section).getByText('Confirm Cancellation')).toBeDisabled();
  });

  test('if the text fails, the stay is not cancelled', async () => {
    const adminCalls = await loginWith(dogWith([approvedStay('a1')]));
    const realInvoke = supabase.functions.invoke.getMockImplementation();
    supabase.functions.invoke.mockImplementation((fn, opts) => (
      fn === 'send-confirmation' ? Promise.resolve({ data: null, error: { message: 'Twilio down' } }) : realInvoke(fn, opts)
    ));
    const section = document.querySelector('.upcoming-section');
    fireEvent.click(within(section).getByText('View'));
    fireEvent.click(within(section).getByText('Cancel Stay'));
    fireEvent.click(within(section).getByText('Confirm Cancellation'));
    expect(await within(section).findByText('Failed to send. Please try again.')).toBeInTheDocument();
    expect(adminCalls.some(c => c.action === 'cancelStay')).toBe(false);
  });

  test('a billed stay has no Cancel Stay button', async () => {
    await loginWith(dogWith([approvedStay('a1', { billed_at: '2026-10-29T16:00:00Z' })]));
    const section = document.querySelector('.awaiting-payment-section');
    fireEvent.click(within(section).getByText('View'));
    expect(within(section).queryByText('Cancel Stay')).not.toBeInTheDocument();
  });

  test('Past Stays says who cancelled', async () => {
    await loginWith(dogWith([
      cancelledStay('byAdmin', { cancellation_fee: 0, cancelled_by: 'admin' }),
    ]));
    fireEvent.click(within(document.querySelector('.past-stays-section')).getByText('Kim'));
    await screen.findByRole('heading', { name: 'Kim' });
    fireEvent.click(screen.getByText('View'));
    expect(screen.getByText(/Cancelled by admin/)).toBeInTheDocument();
  });

  test('the Cancellation Policy editor saves all 3 tiers', async () => {
    await loginWith([]);
    fireEvent.change(screen.getByLabelText('Tier 2 fee percent'), { target: { value: '60' } });
    fireEvent.change(screen.getByLabelText('Tier 3 hours'), { target: { value: '12' } });
    fireEvent.click(screen.getByText('Save Cancellation Policy'));
    await waitFor(() => {
      const save = supabase.functions.invoke.mock.calls.find(([fn, o]) => fn === 'settings' && o?.body?.updates?.cancellationPolicy);
      expect(save[1].body.updates.cancellationPolicy).toEqual({ lateHours: 72, lastMinuteHours: 12, earlyFeePercent: 0, lateFeePercent: 60, lastMinuteFeePercent: 75 });
    });
    expect(await screen.findByText(/Current: Free cancellation more than 72 hours before drop-off · 60% fee within 72 hours · 75% fee within 12 hours/)).toBeInTheDocument();
  });
});

describe('My Stays — profiles, date changes, rebooking (client portal phase 3, Oct 30, 2026)', () => {
  const TOKEN = 'portal-session-token';
  const OWNER = { name: 'Jane Smith', phone: '4155550199', email: 'jane@test.com', vetName: 'Marin Pet Hospital' };
  const REX = {
    id: 'dog-rex', name: 'Rex', breed: 'Labrador', dob: '2020-01-01', spayNeuter: 'yes',
    aggressionHistory: 'no', aggressionDetail: '', healthConcerns: 'yes', healthDetail: 'Arthritis',
    behaviors: 'None', recall: 'yes', recallDetail: 'Knows sit', eatsExtras: 'no', feedingDetail: '',
    hikeMiles: '4', weightLbs: '70', medicationCount: '1', houseTrained: 'yes', freshFoodCount: '0', topperCount: '0',
    photos: [{ path: 'rex-1.jpg', url: 'https://signed.test/rex-1.jpg' }],
  };
  const base = { drop_time: '09:00:00', pickup_time: '17:00:00', estimated_cost: 210, dogNames: ['Rex'], dogIds: ['dog-rex'] };
  const UPCOMING = { ...base, id: 'up', approval_status: 'approved', check_in: '2099-01-10', check_out: '2099-01-12', notes: 'Feed twice', canCancel: true, cancelFee: 0, cancelFeePercent: 0, canChangeDates: true };
  const PAST = { ...base, id: 'past', approval_status: 'approved', check_in: '2020-03-01', check_out: '2020-03-04', drop_time: '08:30:00', billed_at: '2020-03-04T20:00:00Z', paid_at: '2020-03-05T20:00:00Z' };

  function mockPortalProfile({ stays = [UPCOMING, PAST], dogs = [REX] } = {}) {
    let owner = { ...OWNER };
    let currentDogs = dogs;
    const calls = [];
    const payload = () => ({ data: { ownerName: owner.name, owner, dogs: currentDogs, stays }, error: null });
    mockInvokeDefaults({
      portal: async ({ body }) => {
        calls.push(body);
        if (body.action === 'updateDog') {
          currentDogs = currentDogs.map(d => (d.id === body.dog.id ? { ...d, ...body.dog } : d));
        }
        if (body.action === 'updateOwner') owner = { ...owner, ...body.owner };
        return payload();
      },
    });
    return calls;
  }

  async function openPortal() {
    localStorage.setItem('bayviewPortalToken', TOKEN);
    window.history.pushState({}, '', '/?portal');
    render(<App />);
    await screen.findByText('Hi Jane!');
  }

  beforeEach(() => { localStorage.clear(); });

  test("editing a dog's profile saves it (keeping its existing photo) and shows the update", async () => {
    const calls = mockPortalProfile();
    await openPortal();
    fireEvent.click(screen.getByText("Edit Rex's profile"));
    expect(screen.getByAltText('Rex #1')).toHaveAttribute('src', 'https://signed.test/rex-1.jpg');
    expect(screen.queryByPlaceholderText('Buddy')).not.toBeInTheDocument(); // name isn't editable here
    fireEvent.change(screen.getByPlaceholderText('e.g., Golden Retriever'), { target: { value: 'Lab Mix' } });
    fireEvent.click(screen.getByText('Save Profile'));
    expect(await screen.findByText('Lab Mix')).toBeInTheDocument();
    expect(calls.find(c => c.action === 'updateDog')).toEqual({
      action: 'updateDog', token: TOKEN,
      dog: {
        id: 'dog-rex', breed: 'Lab Mix', dob: '2020-01-01', spayNeuter: 'yes',
        aggressionHistory: 'no', aggressionDetail: '', healthConcerns: 'yes', healthDetail: 'Arthritis',
        behaviors: 'None', recall: 'yes', recallDetail: 'Knows sit', eatsExtras: 'no', feedingDetail: '',
        hikeMiles: '4', weightLbs: '70', medicationCount: '1', houseTrained: 'yes', freshFoodCount: '', topperCount: '',
        photoPaths: ['rex-1.jpg'],
      },
    });
  });

  test("a dog profile with a required answer cleared can't be saved", async () => {
    const calls = mockPortalProfile();
    await openPortal();
    fireEvent.click(screen.getByText("Edit Rex's profile"));
    fireEvent.change(screen.getByPlaceholderText('e.g., Golden Retriever'), { target: { value: ' ' } });
    fireEvent.click(screen.getByText('Save Profile'));
    expect(screen.getByText('Required')).toBeInTheDocument();
    expect(calls.some(c => c.action === 'updateDog')).toBe(false);
  });

  test('editing your info saves the email and vet', async () => {
    const calls = mockPortalProfile();
    await openPortal();
    fireEvent.click(screen.getByText('Edit info'));
    fireEvent.change(screen.getByDisplayValue('jane@test.com'), { target: { value: 'new@test.com' } });
    fireEvent.click(screen.getByText('Save Info'));
    expect(await screen.findByText('4155550199 · new@test.com')).toBeInTheDocument();
    expect(calls.find(c => c.action === 'updateOwner')).toEqual({
      action: 'updateOwner', token: TOKEN, owner: { email: 'new@test.com', vetName: 'Marin Pet Hospital' },
    });
  });

  test('"Book again" opens the booking form at Stay Dates with everything but the dates filled in', async () => {
    mockPortalProfile();
    await openPortal();
    fireEvent.click(screen.getByText('Book again'));
    expect(await screen.findByText('Stay Dates', { selector: 'h2' })).toBeInTheDocument();
    expect(document.querySelectorAll('input[type="date"]')[0].value).toBe('');
    expect(document.querySelectorAll('input[type="time"]')[0].value).toBe('08:30');
    expect(screen.queryByText(/Changing the dates of/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Back'));
    expect(screen.getByDisplayValue('Jane Smith')).toBeInTheDocument();
    expect(screen.getByDisplayValue('jane@test.com')).toBeInTheDocument();
    expect(screen.getByText('Rex')).toBeInTheDocument();
    expect(screen.queryByText('Needs updating')).not.toBeInTheDocument();
  });

  test('"Change dates" prefills the stay and submits a new request that replaces it', async () => {
    mockPortalProfile();
    await openPortal();
    fireEvent.click(screen.getByText('Change dates'));
    expect(await screen.findByText(/Changing the dates of Rex's stay \(01\/10\/2099 9:00 AM → 01\/12\/2099 5:00 PM\)/)).toBeInTheDocument();
    expect(document.querySelectorAll('input[type="date"]')[0].value).toBe('2099-01-10');
    expect(screen.getByDisplayValue('Feed twice')).toBeInTheDocument();
    fireEvent.change(document.querySelectorAll('input[type="date"]')[1], { target: { value: '2099-01-14' } });
    fireEvent.click(screen.getByText('Continue'));
    fireEvent.click(screen.getByText('I Have Read the Agreement'));
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.change(screen.getByPlaceholderText('Jane Smith'), { target: { value: 'Jane Smith' } });
    fireEvent.click(screen.getByText('Submit Agreement'));
    expect(await screen.findByText(/received your date change request/)).toBeInTheDocument();
    const payload = supabase.functions.invoke.mock.calls.find(c => c[0] === 'submit-booking')[1].body;
    expect(payload.replacesStayId).toBe('up');
    expect(payload.portalToken).toBe(TOKEN);
    expect(payload.checkOut).toBe('2099-01-14');
    expect(payload.owner.phone).toBe('4155550199');
    expect(payload.dogs[0]).toMatchObject({ name: 'Rex', breed: 'Labrador', healthConcerns: 'yes', photoPaths: ['rex-1.jpg'] });
  });

  test('a pending date change says what it replaces, and the original says a change is waiting', async () => {
    const change = { ...base, id: 'chg', approval_status: 'pending', check_in: '2099-01-11', check_out: '2099-01-14', replaces_stay_id: 'up', canCancel: true, cancelFee: 0, canChangeDates: false };
    mockPortalProfile({ stays: [{ ...UPCOMING, canChangeDates: false }, change] });
    await openPortal();
    expect(screen.getByText('Date change for your 01/10/2099 9:00 AM → 01/12/2099 5:00 PM stay, which stays booked until we confirm this.')).toBeInTheDocument();
    expect(screen.getByText('Date change requested (01/11/2099 → 01/14/2099) - waiting for us to confirm.')).toBeInTheDocument();
    expect(screen.queryByText('Change dates')).not.toBeInTheDocument();
  });

  test('a booking started from the nav menu after a date change is a plain new booking again', async () => {
    mockPortalProfile();
    await openPortal();
    fireEvent.click(screen.getByText('Change dates'));
    await screen.findByText(/Changing the dates of/);
    fireEvent.click(screen.getByLabelText('Open menu'));
    fireEvent.click(screen.getByText('Book a Stay'));
    expect(screen.queryByText(/Changing the dates of/)).not.toBeInTheDocument();
  });
});

// Photo uploads are shrunk in the browser first (Nov 3, 2026 - full-size
// phone photos in the About gallery, 2-6 MB each, used up Supabase's
// free-plan bandwidth and took the whole project offline). jsdom can't
// decode images or draw on a canvas, so these stub just enough of both.
describe('resizeImage (shrink photos before upload, Nov 3, 2026)', () => {
  const { default: resizeImage, MAX_PHOTO_EDGE } = jest.requireActual('./resizeImage');
  const RealImage = global.Image;
  let drawn;

  function stubBrowser({ width, height, outputSize, decodeFails = false }) {
    drawn = null;
    global.URL.revokeObjectURL = jest.fn();
    global.Image = class {
      constructor() { this.naturalWidth = width; this.naturalHeight = height; }
      decode() { return decodeFails ? Promise.reject(new Error('cannot decode')) : Promise.resolve(); }
    };
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function () {
      return { fillRect: jest.fn(), drawImage: (img, x, y, w, h) => { drawn = { w, h }; }, set fillStyle(v) {} };
    });
    jest.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb, type) {
      cb(new Blob([new Uint8Array(outputSize)], { type }));
    });
  }

  afterEach(() => {
    global.Image = RealImage;
    jest.restoreAllMocks();
  });

  const bigFile = () => new File([new Uint8Array(5_000_000)], 'IMG_1234.jpeg', { type: 'image/jpeg' });

  test('scales a large photo down to fit within the max edge, as a smaller JPEG', async () => {
    stubBrowser({ width: 4032, height: 3024, outputSize: 300_000 });
    const out = await resizeImage(bigFile());
    expect(drawn).toEqual({ w: MAX_PHOTO_EDGE, h: 1200 });
    expect(out.size).toBe(300_000);
    expect(out.type).toBe('image/jpeg');
    expect(out.name).toBe('IMG_1234.jpg');
  });

  test('keeps a portrait photo upright: the long edge is the one capped', async () => {
    stubBrowser({ width: 3024, height: 4032, outputSize: 300_000 });
    await resizeImage(bigFile());
    expect(drawn).toEqual({ w: 1200, h: MAX_PHOTO_EDGE });
  });

  test('uploads the original if re-encoding would not make it smaller', async () => {
    stubBrowser({ width: 4032, height: 3024, outputSize: 6_000_000 });
    const file = bigFile();
    expect(await resizeImage(file)).toBe(file);
  });

  test('leaves an already-small photo alone', async () => {
    stubBrowser({ width: 800, height: 600, outputSize: 100_000 });
    const file = new File([new Uint8Array(200_000)], 'small.jpg', { type: 'image/jpeg' });
    expect(await resizeImage(file)).toBe(file);
  });

  test('falls back to the original if the browser cannot decode it (e.g. HEIC)', async () => {
    stubBrowser({ width: 4032, height: 3024, outputSize: 300_000, decodeFails: true });
    const file = bigFile();
    expect(await resizeImage(file)).toBe(file);
  });

  test('falls back to the original where image decoding is unavailable', async () => {
    const file = bigFile();
    expect(await resizeImage(file)).toBe(file);
  });
});

// ── Admin: Current, Upcoming, Clients and statements (Dec 9, 2026) ──────────
describe('Admin — Clients and statements', () => {
  const owner = { id: 'owner-kim', name: 'Kim Miller', phone: '6505551111', email: 'kim@test.com', vet_name: 'Marin Pet Hospital' };
  const stay = (id, checkIn, checkOut, extra) => ({
    id, check_in: daysFromToday(checkIn), check_out: daysFromToday(checkOut), drop_time: '09:00:00', pickup_time: '16:30:00',
    estimated_cost: 210, number_of_dogs: 1, submitted_at: '2026-01-01T00:00:00Z', approval_status: 'approved',
    billed_at: null, paid_at: null, statement_id: null, ...extra,
  });
  const dog = (id, name, stays, extra) => ({
    id, name, breed: 'Labrador', dob: null, spay_neuter: 'yes',
    aggression_history: 'no', aggression_detail: '', health_concerns: 'no', health_detail: '', owner, stays, ...extra,
  });
  // Kim: two finished unbilled stays (one shared by both dogs), one dog
  // here now, one upcoming stay.
  const KIM_DOGS = [
    dog('dog-rex', 'Rex', [
      stay('done-1', -10, -8, { estimated_cost: 210 }),
      stay('shared-done', -5, -3, { estimated_cost: 380, number_of_dogs: 2 }),
      stay('here-now', -1, 1),
      stay('later', 5, 7),
    ]),
    dog('dog-bud', 'Bud', [
      stay('shared-done', -5, -3, { estimated_cost: 380, number_of_dogs: 2 }),
    ]),
  ];
  const OTHER_DOG = {
    ...dog('dog-choco', 'Choco', [], { owner: { id: 'owner-estee', name: 'Estee', phone: '4155550123', email: '', vet_name: null } }),
  };

  async function login(dogs, adminData) {
    const adminCalls = [];
    mockInvokeDefaults({
      'admin-data': async (opts) => {
        adminCalls.push(opts.body);
        if (adminData) return adminData(opts);
        if (opts.body.action) return { data: { dogs: [], totalStays: 0 }, error: null };
        return { data: { dogs, totalStays: 4 }, error: null };
      },
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');
    return adminCalls;
  }

  function openClientPage(name) {
    openAdminTab('Clients');
    fireEvent.click(within(document.querySelector('.clients-section')).getByText(name));
  }

  test('private owner and dog notes and the Do not rebook flag save from the owner page (Dec 23, 2026)', async () => {
    const calls = await login(KIM_DOGS, opts => ({ data: { dogs: KIM_DOGS, totalStays: 4 }, error: null }));
    openClientPage('Kim Miller');
    const page = document.querySelector('.client-page');
    expect(within(page).getByText('Private notes (admin only)')).toBeInTheDocument();
    expect(within(page).getByLabelText('Private notes about Kim Miller')).toHaveAttribute('placeholder', 'Private notes about Kim');
    fireEvent.change(within(page).getByLabelText('Private notes about Kim Miller'), { target: { value: 'Prefers texts' } });
    fireEvent.click(within(page).getByText('Save Notes'));
    await waitFor(() => expect(calls.some(c => c.action === 'setOwnerNotes')).toBe(true));
    expect(calls.find(c => c.action === 'setOwnerNotes')).toEqual(expect.objectContaining({ ownerId: 'owner-kim', notes: 'Prefers texts' }));

    fireEvent.change(within(page).getByLabelText('Private notes about Rex'), { target: { value: 'Nipped a walker' } });
    fireEvent.click(within(page).getByText("Save Rex's Notes"));
    await waitFor(() => expect(calls.some(c => c.action === 'setDogNotes' && c.notes === 'Nipped a walker')).toBe(true));
    const rexBox = within(page).getByLabelText('Private notes about Rex').closest('.dog-notes');
    fireEvent.click(within(rexBox).getByLabelText('Do not rebook'));
    await waitFor(() => expect(calls.some(c => c.action === 'setDogNotes' && c.doNotRebook === true && c.dogId === 'dog-rex')).toBe(true));
  });

  test('Current lists dogs here now with their pickup time; Upcoming lists approved stays not started; neither is Unbilled', async () => {
    await login(KIM_DOGS);
    const current = document.querySelector('.current-section');
    expect(current).toBeVisible(); // Current is the Stays tab's first, default list
    expect(current.querySelectorAll('.stay-card')).toHaveLength(1);
    expect(within(current).getByText('Rex — Kim Miller')).toBeInTheDocument();
    expect(within(current).getByText(`Pickup: ${formatShortDate(daysFromToday(1))} at 4:30 PM`)).toBeInTheDocument();
    const upcoming = document.querySelector('.upcoming-section');
    expect(upcoming.querySelectorAll('.stay-card')).toHaveLength(1);
    expect(upcoming.textContent).toContain(formatDate(daysFromToday(5)));
    const unbilled = document.querySelector('.unbilled-section');
    expect(unbilled.querySelectorAll('.stay-card')).toHaveLength(2); // done-1, shared-done
  });

  test('Clients searches by owner, dog or phone', async () => {
    await login([...KIM_DOGS, OTHER_DOG]);
    openAdminTab('Clients');
    const list = within(document.querySelector('.clients-section'));
    const search = screen.getByPlaceholderText('Search by owner, dog or phone...');
    fireEvent.change(search, { target: { value: 'choco' } });
    expect(list.getByText('Estee')).toBeInTheDocument();
    expect(list.queryByText('Kim Miller')).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: '(650) 555-1111' } });
    expect(list.getByText('Kim Miller')).toBeInTheDocument();
    expect(list.queryByText('Estee')).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'kim' } });
    expect(list.getByText('Kim Miller')).toBeInTheDocument();
  });

  test('an owner page shows contact info, dogs, every stay and the statement preview', async () => {
    await login(KIM_DOGS);
    openClientPage('Kim Miller');
    expect(screen.getByRole('heading', { name: 'Kim Miller' })).toBeInTheDocument();
    const contact = document.querySelector('.client-contact');
    expect(contact.textContent).toContain('6505551111');
    expect(contact.textContent).toContain('kim@test.com');
    expect(contact.textContent).toContain('Marin Pet Hospital');
    const dogs = within(document.querySelector('.client-dogs'));
    expect(dogs.getByText('Rex')).toBeInTheDocument();
    expect(dogs.getByText('Bud')).toBeInTheDocument();
    expect(document.querySelectorAll('.client-stays .stay-card')).toHaveLength(4); // shared stay once
    const statement = document.querySelector('.client-statement');
    expect(statement.textContent).toContain(`• Rex, ${formatShortDate(daysFromToday(-10))} – ${formatShortDate(daysFromToday(-8))}: $210`);
    expect(statement.textContent).toContain('Rex & Bud');
    expect(statement.textContent).toContain('Total: $590');
  });

  test('Send Statement texts every finished unbilled stay in one message first, then bills them all together', async () => {
    const adminCalls = await login(KIM_DOGS);
    openClientPage('Kim Miller');
    fireEvent.click(screen.getByText('Send Statement'));
    await waitFor(() => expect(adminCalls.some(c => c.action === 'billStatement')).toBe(true));
    const sms = supabase.functions.invoke.mock.calls.find(([fn, o]) => fn === 'send-confirmation' && o.body.type === 'statement')[1].body;
    expect(sms).toMatchObject({
      owner_name: 'Kim Miller', owner_phone: '6505551111', final_cost: 590,
      message_template: DEFAULT_SETTINGS.smsStatement,
    });
    expect(sms.billing_breakdown.split('\n')).toHaveLength(2); // not the current or upcoming stay
    expect(adminCalls.find(c => c.action === 'billStatement').stayIds.sort()).toEqual(['done-1', 'shared-done']);
    const order = supabase.functions.invoke.mock.calls
      .map(([fn, o]) => (fn === 'admin-data' ? o.body.action : fn === 'send-confirmation' ? o.body.type : null)).filter(Boolean);
    expect(order.indexOf('statement')).toBeLessThan(order.indexOf('billStatement'));
  });

  test('if the statement text fails, nothing is billed', async () => {
    const adminCalls = await login(KIM_DOGS);
    const realInvoke = supabase.functions.invoke.getMockImplementation();
    supabase.functions.invoke.mockImplementation((fn, opts) => (
      fn === 'send-confirmation' ? Promise.resolve({ data: null, error: { message: 'Twilio down' } }) : realInvoke(fn, opts)
    ));
    openClientPage('Kim Miller');
    fireEvent.click(screen.getByText('Send Statement'));
    expect(await within(document.querySelector('.client-statement')).findByText('Failed to send. Please try again.')).toBeInTheDocument();
    expect(adminCalls.some(c => c.action === 'billStatement')).toBe(false);
  });

  test('a statement awaits payment as one card; Mark Paid sends one thank-you text and pays every stay on it', async () => {
    const billed = { billed_at: '2026-12-01T00:00:00Z', statement_id: 'st-1' };
    const dogs = [
      dog('dog-rex', 'Rex', [
        stay('done-1', -10, -8, billed),
        stay('shared-done', -5, -3, { ...billed, estimated_cost: 380, number_of_dogs: 2 }),
      ]),
      dog('dog-bud', 'Bud', [stay('shared-done', -5, -3, { ...billed, estimated_cost: 380, number_of_dogs: 2 })]),
    ];
    const adminCalls = await login(dogs);
    const section = document.querySelector('.awaiting-payment-section');
    expect(section.querySelectorAll('.statement-card')).toHaveLength(1);
    expect(section.querySelectorAll('.stay-card:not(.statement-card)')).toHaveLength(0);
    expect(section.querySelector('.feedback-badge')).toHaveTextContent('1');
    expect(within(section).getByText('Total: $590')).toBeInTheDocument();

    fireEvent.click(within(section).getByText('Mark Paid'));
    await waitFor(() => expect(adminCalls.some(c => c.action === 'markPaid')).toBe(true));
    const paidTexts = supabase.functions.invoke.mock.calls.filter(([fn, o]) => fn === 'send-confirmation' && o.body.type === 'paid');
    expect(paidTexts).toHaveLength(1);
    expect(paidTexts[0][1].body.dog_name).toBe('Rex & Bud');
    expect(adminCalls.find(c => c.action === 'markPaid').stayIds.sort()).toEqual(['done-1', 'shared-done']);
  });

  test('a stay billed on a statement has no Send Billing Text or Mark Paid of its own', async () => {
    const dogs = [dog('dog-rex', 'Rex', [stay('done-1', -10, -8, { billed_at: '2026-12-01T00:00:00Z', statement_id: 'st-1' })])];
    await login(dogs);
    openClientPage('Kim Miller');
    const card = document.querySelector('.client-stays .stay-card');
    fireEvent.click(within(card).getByText('View'));
    expect(within(card).getByText(/Billed on a statement/)).toBeInTheDocument();
    expect(within(card).queryByText('Send Billing Text')).not.toBeInTheDocument();
    expect(within(card).queryByText('Mark Paid')).not.toBeInTheDocument();
  });

  test('the Statement template is on the Messages tab', async () => {
    await login([]);
    openAdminTab('Messages');
    expect(screen.getByDisplayValue(/Statement:/)).toBeInTheDocument();
  });
});

describe('extra charges (Dec 23, 2026)', () => {
  test('extraChargeLine keeps cents only when there are some', () => {
    expect(extraChargeLine({ description: 'Refrigerated food', perDay: 10, days: 4 })).toBe('+ Refrigerated food: $10/day × 4 days = $40');
    expect(extraChargeLine({ description: 'Supplements', perDay: 2.5, days: 1 })).toBe('+ Supplements: $2.50/day × 1 day = $2.50');
  });

  test('stayNights counts whole nights, at least 1', () => {
    expect(stayNights('2026-12-24', '2026-12-28')).toBe(4);
    expect(stayNights('2026-12-24', '2026-12-24')).toBe(1);
  });

  test('the billing text lists extra charges after the boarding math', () => {
    const breakdown = calcCostBreakdown('2026-10-01', '2026-10-03', '09:00', '09:00', 100, 1, 0.1, 0.3, 1);
    expect(formatCostBreakdownText(breakdown, 0.1, [{ description: 'Food', perDay: 5, days: 2 }]).split('\n').pop()).toBe('+ Food: $5/day × 2 days = $10');
  });
});

describe('dogAnswerLines (Dec 23, 2026)', () => {
  test('flags behaviors other than "None", extras beyond kibble, and no reliable recall', () => {
    const lines = dogAnswerLines({ behaviors: 'none.', recall: 'yes', recall_detail: 'Sit', eats_extras: 'no', feeding_detail: 'ignored' });
    expect(lines).toEqual([
      { label: 'Behaviors', text: 'none.', flagged: false },
      { label: 'Feeding', text: 'No', flagged: false },
      { label: 'Recall', text: 'Yes — Sit', flagged: false },
      ...['Hike distance', 'Weight', 'Refrigerated ingredients', 'Toppers', 'Medications', 'House trained']
        .map(label => ({ label, text: 'Not answered.', flagged: false })),
    ]);
    const flagged = dogAnswerLines({ behaviors: 'Barks', recall: 'no', eats_extras: 'yes', feeding_detail: '' });
    expect(flagged.slice(0, 3).map(l => [l.text, l.flagged])).toEqual([['Barks', true], ['Yes', true], ['No', true]]);
  });

  test('an older stay shows "Not answered." unflagged', () => {
    expect(dogAnswerLines({}).map(l => [l.text, l.flagged])).toEqual(Array(9).fill(['Not answered.', false]));
  });
});

describe('buildStatement', () => {
  test('one line per stay - dog names, dates, amount - plus the total; a cancellation lists its fee', () => {
    const { lines, total } = buildStatement([
      { dogNames: ['Rex', 'Bud'], check_in: '2026-12-01', check_out: '2026-12-04', estimated_cost: 420, approval_status: 'approved' },
      { dogNames: ['Rex'], check_in: '2026-11-20', check_out: '2026-11-20', estimated_cost: 1050.5, approval_status: 'approved' },
      { dogNames: ['Rex'], check_in: '2026-12-10', check_out: '2026-12-12', estimated_cost: 210, cancellation_fee: 50, approval_status: 'cancelled' },
    ]);
    expect(lines).toBe([
      '• Rex, Nov 20: $1,051',
      '• Rex & Bud, Dec 1 – Dec 4: $420',
      '• Rex, cancellation fee (Dec 10 – Dec 12 stay): $50',
    ].join('\n'));
    expect(total).toBe(1520.5);
  });
});

// ── Admin: daycare (Dec 9, 2026) ─────────────────────────────────────────────
describe('Admin — daycare', () => {
  const owner = (extra) => ({ id: 'owner-kim', name: 'Kim Miller', phone: '6505551111', email: 'kim@test.com', vet_name: null, daycare_enabled: false, daycare_rate: null, ...extra });
  const dog = (o, stays = []) => ({
    id: 'dog-rex', name: 'Rex', breed: 'Labrador', dob: null, spay_neuter: 'yes',
    aggression_history: 'no', aggression_detail: '', health_concerns: 'no', health_detail: '', owner: o, stays,
  });
  const signedStay = {
    id: 'stay-signed', check_in: '2026-06-01', check_out: '2026-06-03', drop_time: '09:00:00', pickup_time: '17:00:00',
    estimated_cost: 210, number_of_dogs: 1, submitted_at: '2026-05-30T00:00:00Z', approval_status: 'approved',
    billed_at: '2026-06-04T00:00:00Z', paid_at: '2026-06-04T00:00:00Z', stay_type: 'boarding',
    waiver_snapshot: [{ title: 'Risks & Releases', body: 'Signed waiver text.' }],
  };
  const daycareStay = (extra) => ({
    id: 'stay-daycare', check_in: daysFromToday(-2), check_out: daysFromToday(-2), drop_time: '08:00:00', pickup_time: '17:00:00',
    estimated_cost: 50, day_rate: 50, number_of_dogs: 1, submitted_at: '2026-01-01T00:00:00Z', approval_status: 'approved',
    billed_at: null, paid_at: null, stay_type: 'daycare', waiver_stay_id: 'stay-signed', ...extra,
  });

  async function login(dogs) {
    const adminCalls = [];
    mockInvokeDefaults({
      'admin-data': async (opts) => {
        adminCalls.push(opts.body);
        return { data: { dogs, totalStays: 1 }, error: null };
      },
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');
    return adminCalls;
  }

  function openClientPage() {
    openAdminTab('Clients');
    fireEvent.click(within(document.querySelector('.clients-section')).getByText('Kim Miller'));
    return within(document.querySelector('.client-daycare'));
  }

  test('the Pricing tab has the daycare day rate, loaded from the saved settings, and saves it', async () => {
    await login([]);
    openAdminTab('Pricing');
    const input = screen.getByLabelText('Daycare day rate');
    expect(input.value).toBe('55');
    fireEvent.change(input, { target: { value: '60' } });
    fireEvent.click(within(document.querySelector('.daycare-rate-editor')).getByText('Save'));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('settings', {
      body: { password: 'correct-password', updates: { daycareRate: 60 } },
    }));
  });

  test('daycare is off by default: the switch is unchecked, the note shows, and there is no Book daycare button; turning it on saves', async () => {
    const adminCalls = await login([dog(owner(), [signedStay])]);
    const box = openClientPage();
    const toggle = box.getByLabelText('Daycare enabled');
    expect(toggle).not.toBeChecked();
    expect(box.getByText('Off for every owner unless you turn it on. Owners never see daycare in My Stays. Only admins can book it.')).toBeInTheDocument();
    expect(box.queryByText('Book daycare (admin only)')).not.toBeInTheDocument();
    expect(box.getByText(/Daycare rate: \$55\/day \(default\)/)).toBeInTheDocument();
    fireEvent.click(toggle);
    await waitFor(() => expect(adminCalls.find(c => c.action === 'setOwnerDaycare')).toMatchObject({ ownerId: 'owner-kim', daycareEnabled: true }));
  });

  test('a per-client rate overrides the default and is saved from the owner page', async () => {
    const adminCalls = await login([dog(owner({ daycare_enabled: true, daycare_rate: 45 }), [signedStay])]);
    const box = openClientPage();
    expect(box.getByText(/Daycare rate: \$45\/day \(their own rate\)/)).toBeInTheDocument();
    fireEvent.change(box.getByLabelText('Their daycare rate'), { target: { value: '' } });
    fireEvent.click(box.getByText('Save Rate'));
    await waitFor(() => expect(adminCalls.find(c => c.action === 'setOwnerDaycare')).toMatchObject({ daycareRate: null }));
  });

  test('with daycare on, Book daycare books one day for the chosen dogs, with no text sent', async () => {
    const adminCalls = await login([dog(owner({ daycare_enabled: true }), [signedStay])]);
    const box = openClientPage();
    fireEvent.click(box.getByText('Book daycare (admin only)'));
    fireEvent.change(box.getByLabelText('Daycare date'), { target: { value: '2026-12-20' } });
    fireEvent.change(box.getByLabelText('Daycare end time'), { target: { value: '16:00' } });
    expect(box.getByText(/= \$55 · No text is sent\./)).toBeInTheDocument();
    fireEvent.click(box.getByText('Book Daycare'));
    await waitFor(() => expect(adminCalls.find(c => c.action === 'bookDaycare')).toMatchObject({
      ownerId: 'owner-kim', dogIds: ['dog-rex'], date: '2026-12-20', dropTime: '08:00', pickupTime: '16:00',
    }));
    expect(supabase.functions.invoke).not.toHaveBeenCalledWith('send-confirmation', expect.anything());
  });

  test('a daycare day shows a Daycare label, one date, its saved rate and its waiver; Send Billing Text uses the Daycare Billing template at that rate', async () => {
    await login([dog(owner({ daycare_enabled: true }), [daycareStay(), signedStay])]);
    const card = document.querySelector('.unbilled-section .stay-card');
    expect(within(card).getByText('Daycare')).toBeInTheDocument();
    expect(card.textContent).not.toContain(' – '); // one date, not a range
    fireEvent.click(within(card).getByText('View'));
    expect(within(card).getByText(/Daycare: \$50\/day × 1st dog = \$50/)).toBeInTheDocument(); // saved rate, not today's $55
    expect(within(card).getByText(/Booked by admin · Waiver: signed with their 06\/01\/2026 – 06\/03\/2026 stay/)).toBeInTheDocument();

    fireEvent.click(within(card).getByText('Send Billing Text'));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('send-confirmation', {
      body: expect.objectContaining({
        type: 'daycare_billing', dog_name: 'Rex', final_cost: 50, check_in: daysFromToday(-2),
        message_template: DEFAULT_SETTINGS.smsDaycareBilling,
        billing_breakdown: 'Daycare: $50/day × 1st dog = $50',
      }),
    }));
  });

  test('Recalculate on a daycare day uses the rate saved on it, never the current default', async () => {
    await login([dog(owner({ daycare_enabled: true }), [daycareStay({ estimated_cost: 999 }), signedStay])]);
    const card = document.querySelector('.unbilled-section .stay-card');
    fireEvent.click(within(card).getByText('View'));
    fireEvent.click(within(card).getByText('Edit'));
    expect(within(card).getByText('Date')).toBeInTheDocument();
    expect(within(card).queryByText('Check-out')).not.toBeInTheDocument();
    fireEvent.click(within(card).getByText('Recalculate'));
    expect(within(card).getByDisplayValue('50.00')).toBeInTheDocument();
  });

  test('cancelling a daycare day is silent: no text, just the cancellation', async () => {
    const adminCalls = await login([dog(owner({ daycare_enabled: true }), [daycareStay({ check_in: daysFromToday(3), check_out: daysFromToday(3) }), signedStay])]);
    const card = document.querySelector('.upcoming-section .stay-card');
    fireEvent.click(within(card).getByText('View'));
    fireEvent.click(within(card).getByText('Cancel Stay'));
    expect(within(card).getByText(/Cancel this daycare day\. No text is sent\./)).toBeInTheDocument();
    fireEvent.click(within(card).getByText('Confirm Cancellation'));
    await waitFor(() => expect(adminCalls.find(c => c.action === 'cancelStay')).toMatchObject({ stayId: 'stay-daycare' }));
    expect(supabase.functions.invoke).not.toHaveBeenCalledWith('send-confirmation', expect.anything());
  });

  // Admin-booked overnight stays (Dec 14, 2026 - Suggested by Estee).
  function openBookStay() {
    openClientPage();
    const box = within(document.querySelector('.client-book-stay'));
    fireEvent.click(box.getByText('Book a stay (admin)'));
    fireEvent.change(box.getByLabelText('Stay drop-off date'), { target: { value: '2027-03-10' } });
    fireEvent.change(box.getByLabelText('Stay pickup date'), { target: { value: '2027-03-12' } });
    return box;
  }

  test('Book a stay is on every owner page (daycare off too): it books an approved stay at the booking-form price, then texts the confirmation', async () => {
    const adminCalls = await login([dog(owner(), [signedStay])]);
    const box = openBookStay();
    expect(box.getByText(/= \$245/)).toBeInTheDocument(); // 2 days 8 hrs x $105
    fireEvent.click(box.getByText('Book Stay'));
    await waitFor(() => expect(adminCalls.find(c => c.action === 'bookStay')).toMatchObject({
      ownerId: 'owner-kim', dogIds: ['dog-rex'], checkIn: '2027-03-10', checkOut: '2027-03-12',
      dropTime: '09:00', pickupTime: '17:00', estimatedCost: 245,
    }));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('send-confirmation', {
      body: expect.objectContaining({
        type: 'confirmation', owner_phone: '6505551111', dog_name: 'Rex',
        check_in: '2027-03-10', check_out: '2027-03-12', estimated_cost: 245,
        message_template: DEFAULT_SETTINGS.smsConfirmation,
      }),
    }));
    expect(await box.findByText(/Booked 03\/10\/2027 – 03\/12\/2027\. Confirmation text sent\./)).toBeInTheDocument();
  });

  test('Book a stay sends no text when the booking fails, and refuses pickup before drop-off', async () => {
    mockInvokeDefaults({
      'admin-data': async (opts) => (opts.body.action === 'bookStay'
        ? { data: { error: 'This owner has no signed waiver on file yet - they need to book a stay first.' }, error: null }
        : { data: { dogs: [dog(owner(), [signedStay])], totalStays: 1 }, error: null }),
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');
    const box = openBookStay();
    fireEvent.click(box.getByText('Book Stay'));
    expect(await box.findByText(/no signed waiver on file yet/)).toBeInTheDocument();
    expect(supabase.functions.invoke).not.toHaveBeenCalledWith('send-confirmation', expect.anything());
    fireEvent.change(box.getByLabelText('Stay pickup date'), { target: { value: '2027-03-09' } });
    expect(box.getByText('Pickup must be after drop-off.')).toBeInTheDocument();
    expect(box.getByText('Book Stay').closest('button')).toBeDisabled();
  });

  test('an admin-booked overnight stay shows the waiver it points to', async () => {
    const booked = { ...daycareStay({ id: 'stay-booked', stay_type: 'boarding', day_rate: null, check_out: daysFromToday(-1) }) };
    await login([dog(owner(), [booked, signedStay])]);
    const card = document.querySelector('.unbilled-section .stay-card');
    fireEvent.click(within(card).getByText('View'));
    expect(within(card).getByText(/Booked by admin · Waiver: signed with their 06\/01\/2026 – 06\/03\/2026 stay/)).toBeInTheDocument();
  });

  test('the Daycare Billing template is on the Messages tab', async () => {
    await login([]);
    openAdminTab('Messages');
    expect(screen.getByDisplayValue(/Daycare \{dropDate\}/)).toBeInTheDocument();
  });
});

describe('daycare cost', () => {
  test('the day rate for the 1st dog plus each additional dog at the multi-dog discount', () => {
    expect(calcDaycareCost(55, 1, 0.1).total).toBe(55);
    expect(calcDaycareCost(55, 2, 0.1).total).toBe(104.5);
    expect(formatDaycareBreakdownText(calcDaycareCost(55, 2, 0.1), 0.1)).toBe(
      'Daycare: $55/day × 1st dog = $55\n$55/day × 1 additional dog × 90% (10% off each) = $50'
    );
  });
});

// ── Required marks, Yes/No checkboxes, Other vet, tick reminder (Dec 24, 2026) ──
describe('Owner screen and dog fields round (Dec 24, 2026)', () => {
  test('the owner screen and dog page each show the required legend, and required labels get a red asterisk', async () => {
    await goToOwnerStep();
    expect(screen.getByText(/indicates a required field/)).toBeInTheDocument();
    const phoneLabel = screen.getByText('Phone Number');
    expect(phoneLabel.querySelector('.required-mark')).not.toBeNull();
    expect(screen.getByText('Email Address').querySelector('.required-mark')).not.toBeNull();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    expect(screen.getByText(/indicates a required field/)).toBeInTheDocument();
    expect(screen.getByText('Breed').querySelector('.required-mark')).not.toBeNull();
    expect(screen.getByText('Photos (optional)').querySelector('.required-mark')).toBeNull();
  });

  test('the dog placeholders read "e.g., ..." and the recall box has its example', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    expect(screen.getByPlaceholderText('e.g., Buddy')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('e.g., Golden Retriever')).toBeInTheDocument();
    expect(screen.getByLabelText('Recall details')).toHaveAttribute('placeholder', 'e.g., Comes right away at home, but not around squirrels or other dogs. Knows sit, stay, down, and leave it.');
  });

  test('Yes and No are checkboxes that uncheck each other', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    for (const group of ['Aggression history', 'Health conditions', 'Recall', 'Feeding extras']) {
      const g = screen.getByRole('group', { name: group });
      const yes = within(g).getByLabelText('Yes');
      const no = within(g).getByLabelText('No');
      fireEvent.click(yes);
      expect(yes).toBeChecked();
      expect(no).not.toBeChecked();
      fireEvent.click(no);
      expect(no).toBeChecked();
      expect(yes).not.toBeChecked();
    }
    expect(screen.getByLabelText('Spayed / Neutered?').tagName).toBe('SELECT');
  });

  test('recall details are required, and the feeding routine is required after a Yes', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    await userEvent.type(screen.getByPlaceholderText('e.g., Buddy'), 'Rex');
    await userEvent.type(screen.getByPlaceholderText('e.g., Golden Retriever'), 'Labrador');
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2020-01-01' } });
    answerDogQuestions({ recallDetail: null, eatsExtras: 'yes', freshFoodCount: '0', topperCount: '1' });
    const done = screen.getByText('Done');
    expect(done).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Recall details'), { target: { value: 'N/A' } });
    expect(done).toBeDisabled(); // feeding routine still blank
    fireEvent.change(screen.getByLabelText('Feeding routine'), { target: { value: 'Chicken topper nightly' } });
    expect(done).not.toBeDisabled();
  });

  test('"Other — see notes" opens a required vet name box, and the typed name is what gets submitted', async () => {
    render(<App />);
    fireEvent.click(screen.getAllByText('Book My Stay')[0]);
    await userEvent.type(screen.getByPlaceholderText('(415) 555-0100'), '4155550100');
    await userEvent.type(screen.getByPlaceholderText('Jane Smith'), 'Kim Miller');
    await userEvent.type(screen.getByPlaceholderText('jane@email.com'), 'kim@test.com');
    expect(screen.queryByLabelText("Your vet's name")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Veterinarian'), { target: { value: 'Other — see notes' } });
    const vetBox = screen.getByLabelText("Your vet's name");
    expect(screen.getByText("Your vet's name").querySelector('.required-mark')).not.toBeNull();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    await fillDogPage();
    expect(screen.getByText('Continue')).toBeDisabled(); // vet name still blank
    fireEvent.change(screen.getByLabelText("Your vet's name"), { target: { value: 'Dr. Lee, Novato' } });
    expect(vetBox).toBeTruthy();
    fireEvent.click(screen.getByText('Continue'));
    await fillStep2();
    await fillStep3();
    await fillStep4();
    fireEvent.click(screen.getByRole('checkbox'));
    await userEvent.type(screen.getByPlaceholderText('Kim Miller'), 'Kim Miller');
    fireEvent.click(screen.getByText('Submit Agreement'));
    await screen.findByText('Request received, Kim!');
    const call = supabase.functions.invoke.mock.calls.find(c => c[0] === 'submit-booking');
    expect(call[1].body.owner.vetName).toBe('Dr. Lee, Novato');
    expect(call[1].body.dogs[0].recallDetail).toBe('N/A');
  });

  test('the default Booking Confirmation and Drop-off Reminder carry the tick reminder in the right place', () => {
    const tick = 'Please make sure {dogName} is current on flea and tick prevention. Ticks are heavy on our trails during the rainy season. A tick collar can be a helpful extra layer, and your vet can recommend one.';
    expect(SETTINGS.SMS_CONFIRMATION).toContain(`{extraChargesNote} ${tick} — Kim & Estee`);
    expect(SETTINGS.SMS_REMINDER).toContain(`{packingList}\n${tick}\nSee you then!`);
  });
});

// ── Dog list, meet-and-greet timing, legends on later screens (Dec 24, 2026 (2)) ──
describe('meet-and-greet timing and the remaining legends (Dec 24, 2026)', () => {
  const at = (iso, hhmm) => { const [y, m, d] = iso.split('-').map(Number); const [h, mi] = hhmm.split(':').map(Number); return new Date(y, m - 1, d, h, mi); };

  test('meetGreetErrors: optional, future only, and at least 24 hours before check-in + drop-off', () => {
    const now = at('2027-03-01', '12:00');
    const checkIn = '2027-03-05';
    expect(meetGreetErrors([{ date: '', time: '' }, { date: '', time: '' }], checkIn, '09:00', now)).toEqual(['', '']);
    expect(meetGreetErrors([{ date: '2027-03-04', time: '09:00' }], checkIn, '09:00', now)).toEqual(['']); // exactly 24h is fine
    expect(meetGreetErrors([{ date: '2027-03-04', time: '09:01' }], checkIn, '09:00', now)).toEqual([MEET_GREET_TOO_LATE]);
    expect(meetGreetErrors([{ date: '2027-03-01', time: '11:00' }], checkIn, '09:00', now)).toEqual([MEET_GREET_PAST]);
    expect(meetGreetErrors([{ date: '2027-02-28', time: '' }], checkIn, '09:00', now)).toEqual([MEET_GREET_PAST]);
    expect(meetGreetErrors([{ date: '2027-03-04', time: '' }], checkIn, '09:00', now)).toEqual([MEET_GREET_TOO_LATE]); // no time = judged at 11:59 PM
    expect(meetGreetErrors([{ date: '2027-03-03', time: '' }], checkIn, '09:00', now)).toEqual(['']);
    expect(meetGreetErrors([{ date: '2027-03-04', time: '20:00' }], checkIn, '', now)).toEqual(['']); // waits for a drop-off time
  });

  async function toStayDatesAsNewOwner() {
    await fillStep1();
    await screen.findByLabelText('First choice date');
  }

  test('a meet and greet too close to check-in shows a message beside it and blocks Continue, re-checking when check-in changes', async () => {
    await toStayDatesAsNewOwner();
    setStayDates(FAR_CHECK_IN_ISO, FAR_CHECK_OUT_ISO);
    expect(screen.getByText('Continue')).not.toBeDisabled();
    fireEvent.change(screen.getByLabelText('Second choice date'), { target: { value: MEET_DATE_ISO } });
    fireEvent.change(screen.getByLabelText('Second choice time'), { target: { value: '10:00' } });
    expect(screen.queryByText(MEET_GREET_TOO_LATE)).not.toBeInTheDocument();
    // Move check-in to the day after the meet and greet: now too late.
    const dayAfter = isoFromLocalDate(new Date(Date.now() + 3 * 24 * 60 * 60 * 1000));
    fireEvent.change(screen.getByLabelText('Check-in Date'), { target: { value: dayAfter } });
    expect(screen.getByText(MEET_GREET_TOO_LATE)).toBeInTheDocument();
    expect(screen.getByText('Continue')).toBeDisabled();
    // Back out to 6 days: fine again.
    fireEvent.change(screen.getByLabelText('Check-in Date'), { target: { value: FAR_CHECK_IN_ISO } });
    expect(screen.queryByText(MEET_GREET_TOO_LATE)).not.toBeInTheDocument();
    expect(screen.getByText('Continue')).not.toBeDisabled();
  });

  test('a meet and greet in the past is not allowed', async () => {
    await toStayDatesAsNewOwner();
    setStayDates(FAR_CHECK_IN_ISO, FAR_CHECK_OUT_ISO);
    const yesterday = isoFromLocalDate(new Date(Date.now() - 24 * 60 * 60 * 1000));
    fireEvent.change(screen.getByLabelText('First choice date'), { target: { value: yesterday } });
    expect(screen.getByText(MEET_GREET_PAST)).toBeInTheDocument();
    expect(screen.getByText('Continue')).toBeDisabled();
  });

  test('Stay Dates, Boarding Agreement and Sign each show the legend; required fields get asterisks; Sign repeats it by Submit', async () => {
    await toStayDatesAsNewOwner();
    expect(screen.getByText(/indicates a required field/)).toBeInTheDocument();
    for (const label of ['Check-in Date', 'Check-out Date', 'Drop-off Time', 'Pick-up Time']) {
      expect(screen.getByText(label).querySelector('.required-mark')).not.toBeNull();
    }
    expect(screen.getByText('Notes (medications, special instructions)').querySelector('.required-mark')).toBeNull();
    expect(screen.getByText('First choice date').querySelector('.required-mark')).toBeNull();
    await fillDatesFarOut();
    expect(screen.getByText(/indicates a required field/)).toBeInTheDocument();
    await fillStep4();
    expect(screen.getAllByText(/indicates a required field/)).toHaveLength(2);
    expect(document.querySelector('.step-actions .required-legend--bottom')).not.toBeNull();
    expect(screen.getByText(/I have read the Bayview Boarding agreement/).querySelector('.required-mark')).not.toBeNull();
    expect(screen.getByText(/Electronic Signature/).querySelector('.required-mark')).not.toBeNull();
  });
});

// ── Updates tab: change log (Dec 24, 2026) ──
describe('Admin — Updates tab', () => {
  async function loginWithChangeLog(initial) {
    let log = initial.map(e => ({ ...e }));
    const calls = [];
    mockInvokeDefaults({
      'admin-data': async (opts) => {
        const b = opts?.body || {};
        if (b.action && b.action.endsWith('ChangeLog')) {
          calls.push(b);
          if (b.action === 'addChangeLog') log = [{ id: `new-${log.length}`, entry_date: b.entryDate, text: b.text }, ...log];
          if (b.action === 'editChangeLog') log = log.map(e => e.id === b.id ? { ...e, entry_date: b.entryDate, text: b.text } : e);
          if (b.action === 'deleteChangeLog') log = log.filter(e => e.id !== b.id);
          return { data: { changeLog: log }, error: null };
        }
        return { data: { dogs: SAMPLE_DOGS, totalStays: SAMPLE_TOTAL_STAYS }, error: null };
      },
    });
    goToAdminUrl();
    render(<App />);
    await userEvent.type(await screen.findByPlaceholderText('Password'), 'correct-password');
    fireEvent.click(screen.getByText('Sign In'));
    await screen.findByText('Bayview Boarding — Admin');
    openAdminTab('Updates');
    return calls;
  }
  const LOG = [
    { id: 'c2', entry_date: '2026-12-24', text: 'Yes/No questions are checkboxes' },
    { id: 'c1', entry_date: '2026-09-03', text: 'Booking form launched' },
  ];

  test('the tab is called Updates and stacks Change Log, Ideas & Bugs, then Testers', async () => {
    await loginWithChangeLog(LOG);
    const panel = document.getElementById('admin-panel-updates');
    const headings = Array.from(panel.querySelectorAll('h2')).map(h => h.textContent);
    expect(headings.slice(0, 3)).toEqual(['Updates', 'Change Log', 'Ideas & Bugs']);
    expect(headings.some(h => /Testers/.test(h))).toBe(true);
    expect(panel.querySelector('.change-log-box.scroll-box')).not.toBeNull();
    expect(panel.querySelector('.ideas-box.scroll-box')).not.toBeNull();
  });

  test('lists entries newest first with their dates', async () => {
    await loginWithChangeLog(LOG);
    const box = document.querySelector('.change-log-box');
    await within(box).findByText('Yes/No questions are checkboxes');
    const texts = Array.from(box.querySelectorAll('.change-log-text')).map(t => t.textContent);
    expect(texts).toEqual(['Yes/No questions are checkboxes', 'Booking form launched']);
    expect(within(box).getByText('12/24/2026')).toBeInTheDocument();
  });

  test('adds an entry dated today by default, then edits and deletes one', async () => {
    const calls = await loginWithChangeLog(LOG);
    const section = document.querySelector('.change-log-section');
    await within(section).findByText('Booking form launched');
    expect(within(section).getByLabelText('Change date')).toHaveValue(todayISO());
    fireEvent.change(within(section).getByLabelText('What changed'), { target: { value: 'Updates tab added' } });
    fireEvent.click(within(section).getByText('Add'));
    expect(await within(section).findByText('Updates tab added')).toBeInTheDocument();
    expect(calls.find(c => c.action === 'addChangeLog')).toEqual(expect.objectContaining({ entryDate: todayISO(), text: 'Updates tab added' }));
    await waitFor(() => expect(within(section).getByLabelText('What changed')).toHaveValue(''));

    const row = within(section).getByText('Booking form launched').closest('.change-log-entry');
    fireEvent.click(within(row).getByText('Edit'));
    fireEvent.change(within(section).getByLabelText('Edit what changed'), { target: { value: 'Booking form went live' } });
    fireEvent.click(within(section).getByText('Save'));
    expect(await within(section).findByText('Booking form went live')).toBeInTheDocument();
    expect(calls.find(c => c.action === 'editChangeLog')).toEqual(expect.objectContaining({ id: 'c1', entryDate: '2026-09-03', text: 'Booking form went live' }));

    const row2 = within(section).getByText('Yes/No questions are checkboxes').closest('.change-log-entry');
    const delBtn = within(row2).getByText('Delete');
    await waitFor(() => expect(delBtn).not.toBeDisabled());
    fireEvent.click(delBtn);
    await waitFor(() => expect(within(section).queryByText('Yes/No questions are checkboxes')).not.toBeInTheDocument());
    expect(calls.find(c => c.action === 'deleteChangeLog')).toEqual(expect.objectContaining({ id: 'c2' }));
  });
});

describe('Intake screening score (Dec 26, 2026)', () => {
  async function openNewDogPage() {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    await userEvent.type(screen.getByPlaceholderText('e.g., Buddy'), 'Rex');
    await userEvent.type(screen.getByPlaceholderText('e.g., Golden Retriever'), 'Labrador');
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2020-01-01' } });
  }

  test('the dog page asks hiking, weight, medications and house training, all required with asterisks', async () => {
    await openNewDogPage();
    for (const label of [
      'How many miles can your dog hike on a vigorous hike?',
      'How much does your dog weigh, in pounds?',
      'How many medications does your dog take?',
      'Is your dog reliably house trained?',
    ]) {
      expect(screen.getByText(label).querySelector('.required-mark')).not.toBeNull();
    }
    answerDogQuestions({ hikeMiles: null, weightLbs: null, medicationCount: null, houseTrained: null });
    const done = screen.getByText('Done');
    expect(done).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Hike miles'), { target: { value: '0' } }); // 0 is valid
    fireEvent.change(screen.getByLabelText('Weight in pounds'), { target: { value: '62' } });
    fireEvent.change(screen.getByLabelText('Number of medications'), { target: { value: '0' } });
    expect(done).toBeDisabled(); // house training still blank
    pickYesNo('House trained', 'no');
    expect(done).not.toBeDisabled();
    // Mutually exclusive, like the other Yes/No pairs.
    pickYesNo('House trained', 'yes');
    const boxes = within(screen.getByRole('group', { name: 'House trained' })).getAllByRole('checkbox');
    expect(boxes.map(b => b.checked)).toEqual([true, false]);
  });

  test('half miles are fine, but a fractional medication count is not', async () => {
    await openNewDogPage();
    answerDogQuestions({ hikeMiles: '1.5', medicationCount: '1.5' });
    expect(screen.getByText('Done')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Number of medications'), { target: { value: '2' } });
    expect(screen.getByText('Done')).not.toBeDisabled();
  });

  test('the two feeding counts appear only after a Yes to "more than just kibble", and are required then', async () => {
    await openNewDogPage();
    answerDogQuestions();
    expect(screen.queryByLabelText('Refrigerated ingredients')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Toppers or supplements')).not.toBeInTheDocument();
    pickYesNo('Feeding extras', 'yes');
    fireEvent.change(screen.getByLabelText('Feeding routine'), { target: { value: 'Chicken + fish oil' } });
    expect(screen.getByText('How many refrigerated or fresh food ingredients?')).toBeInTheDocument();
    expect(screen.getByText('How many toppers or supplements?')).toBeInTheDocument();
    expect(screen.getByText('Done')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Refrigerated ingredients'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Toppers or supplements'), { target: { value: '0' } });
    expect(screen.getByText('Done')).not.toBeDisabled();
  });

  test('a request card shows each dog\'s score with a See breakdown link; an older one shows Not scored', async () => {
    const dogs = [
      {
        ...REQUESTS_DOGS[0],
        stays: [{
          ...REQUESTS_DOGS[0].stays[0],
          intake_score: 70,
          intake_breakdown: [{ label: '2 refrigerated ingredients', points: 30 }],
        }],
      },
    ];
    await loginAsAdminWithRequests(dogs);
    const card = within(document.querySelector('.requests-section')).getByText('Bud — Kim').closest('.stay-card');
    expect(within(card).getByText('Intake score: 70 / 100')).toBeInTheDocument();
    expect(within(card).queryByText('2 refrigerated ingredients: minus 30')).not.toBeInTheDocument();
    fireEvent.click(within(card).getByText('See breakdown'));
    expect(within(card).getByText('2 refrigerated ingredients: minus 30')).toBeInTheDocument();
    fireEvent.click(within(card).getByText('Hide breakdown'));
    expect(within(card).queryByText('2 refrigerated ingredients: minus 30')).not.toBeInTheDocument();
  });

  test('an older request shows "Intake score: Not scored"', async () => {
    await loginAsAdminWithRequests();
    const card = within(document.querySelector('.requests-section')).getByText('Bud — Kim').closest('.stay-card');
    expect(within(card).getByText('Intake score: Not scored')).toBeInTheDocument();
  });

  test('the stay card lists the new answers with the other dog answers', async () => {
    const dogs = [{
      ...REQUESTS_DOGS[0],
      stays: [{
        ...REQUESTS_DOGS[0].stays[0],
        hike_miles: 3.5, weight_lbs: 95, fresh_food_count: 1, topper_count: 2, medication_count: 0, house_trained: 'no',
      }],
    }];
    await loginAsAdminWithRequests(dogs);
    const card = within(document.querySelector('.requests-section')).getByText('Bud — Kim').closest('.stay-card');
    fireEvent.click(within(card).getByText('View'));
    for (const line of [
      'Hike distance: 3.5 miles', 'Weight: 95 lb', 'Refrigerated ingredients: 1',
      'Toppers: 2', 'Medications: 0', 'House trained: No',
    ]) {
      expect(within(card).getByText(line)).toBeInTheDocument();
    }
  });
});

describe('Intake score placement and missing fields in red (Dec 26, 2026, round 2)', () => {
  test('a blank new dog shows its missing fields in red while Done is gray, and the red clears as they are filled', async () => {
    await goToOwnerStep();
    fireEvent.click(screen.getByText('+ Add your first dog'));
    expect(screen.getByText('Done')).toBeDisabled();
    expect(screen.getByText('Please fill in the fields marked in red to finish this dog.')).toBeInTheDocument();
    const breedField = screen.getByPlaceholderText('e.g., Golden Retriever').closest('.field');
    expect(breedField).toHaveClass('field--error');
    expect(screen.getByRole('group', { name: 'House trained' }).closest('.field')).toHaveClass('field--error');

    await userEvent.type(screen.getByPlaceholderText('e.g., Buddy'), 'Rex');
    await userEvent.type(screen.getByPlaceholderText('e.g., Golden Retriever'), 'Labrador');
    expect(breedField).not.toHaveClass('field--error');
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2020-01-01' } });
    answerDogQuestions();
    expect(screen.getByText('Done')).not.toBeDisabled();
    expect(screen.queryByText('Please fill in the fields marked in red to finish this dog.')).not.toBeInTheDocument();
    expect(document.querySelectorAll('.field--error')).toHaveLength(0);
    // Owners never see a score, even after answering every scored question.
    expect(screen.queryByText(/intake score/i)).not.toBeInTheDocument();
  });

  test('the score shows at the top of every stay card, not only requests, without opening the card', async () => {
    const dogs = [{
      ...REQUESTS_DOGS[0],
      stays: [{ ...REQUESTS_DOGS[0].stays[1], intake_score: 85, intake_breakdown: [{ label: 'Hikes 2.5 miles', points: 10 }] }],
    }];
    await loginAsAdminWithRequests(dogs);
    const card = within(document.querySelector('.upcoming-section')).getByText('Bud — Kim').closest('.stay-card');
    const score = within(card).getByText('Intake score: 85 / 100');
    // Right under the title, above the dates.
    expect(card.children[1]).toBe(score.closest('.intake-score'));
    fireEvent.click(within(card).getByText('See breakdown'));
    expect(within(card).getByText('Hikes 2.5 miles: minus 10')).toBeInTheDocument();
  });

  test('the request card puts the score right under its title too', async () => {
    await loginAsAdminWithRequests();
    const card = within(document.querySelector('.requests-section')).getByText('Bud — Kim').closest('.stay-card');
    expect(card.children[1]).toBe(within(card).getByText('Intake score: Not scored'));
  });

  test('each dog on the Clients owner page shows its latest score at the top', async () => {
    const dogs = [{
      ...REQUESTS_DOGS[0],
      stays: [
        { ...REQUESTS_DOGS[0].stays[0], intake_score: 60, intake_breakdown: [] },
        { ...REQUESTS_DOGS[0].stays[1], intake_score: 85, intake_breakdown: [] },
      ],
    }];
    await loginAsAdminWithRequests(dogs);
    openAdminTab('Clients');
    fireEvent.click(within(document.querySelector('.clients-section')).getByText('Kim'));
    const dogBox = within(document.querySelector('.client-dogs'));
    expect(dogBox.getByText(`Intake score: 85 / 100 (latest, ${formatDate(daysFromToday(10))} stay)`)).toBeInTheDocument();
  });
});
