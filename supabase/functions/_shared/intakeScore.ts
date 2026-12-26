// Intake screening score (Dec 26, 2026, on request): a guide for Kim and
// Estee to how much work a stay is likely to be. Starts at 100 and takes
// points off per answer; never below 0. Admin-only - never sent to an
// owner, never shown in My Stays, and never approves, denies or blocks
// anything. Worked out once, when a request is submitted, and saved on
// that stay's stay_dogs row with the answers it came from, so changing a
// point value here never changes an old score.
//
// THE POINT VALUES - change them here, nowhere else.
export const INTAKE_SCORE_POINTS = {
  start: 100,
  perFreshIngredient: 15, // each refrigerated or fresh food ingredient
  perTopper: 5,           // each topper or supplement
  perMedication: 5,
  aggression: 25,         // aggression history answered Yes
  noRecall: 15,           // recall answered No
  health: 5,              // health conditions or heat sensitivity answered Yes
  notHouseTrained: 25,    // house trained answered No
  // Hiking distance: the first band the dog's miles reach.
  hiking: [
    { atLeastMiles: 4, points: 0 },
    { atLeastMiles: 3, points: 5 },
    { atLeastMiles: 2, points: 10 },
    { atLeastMiles: 1, points: 15 },
    { atLeastMiles: 0, points: 20 },
  ],
  weightOverLbs: 80,      // minus perPoundOver for every whole pound over this
  perPoundOver: 1,
  puppyUnder6Months: 20,  // age on the check-in date
  puppyUnder1Year: 15,
};

export interface IntakeLine { label: string; points: number }
export interface IntakeResult { score: number; breakdown: IntakeLine[] }

// The answers a score is made from, as stay_dogs/dogs columns.
export interface IntakeInput {
  dob?: string | null;
  weight_lbs?: number | null;
  eats_extras?: string | null;
  fresh_food_count?: number | null;
  topper_count?: number | null;
  medication_count?: number | null;
  hike_miles?: number | null;
  recall?: string | null;
  house_trained?: string | null;
  aggression_history?: string | null;
  health_concerns?: string | null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// "2 refrigerated ingredients: minus 30" - how a line reads on the
// request card's breakdown.
export function formatIntakeLine(line: IntakeLine): string {
  return `${line.label}: minus ${line.points}`;
}

// True when the check-in date is before `dob` plus `months` months.
function youngerThan(dob: string, checkIn: string, months: number): boolean {
  const [y, m, d] = dob.split("-").map(Number);
  const [cy, cm, cd] = checkIn.split("-").map(Number);
  return Date.UTC(cy, cm - 1, cd) < Date.UTC(y, m - 1 + months, d);
}

const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isYesNo = (v: unknown) => v === "yes" || v === "no";

// The score for one dog on a stay starting `checkIn`, or null when any
// answer it needs is missing (an older stay, or an older booking page).
export function scoreIntake(a: IntakeInput, checkIn: string): IntakeResult | null {
  const p = INTAKE_SCORE_POINTS;
  const extras = a.eats_extras === "yes";
  if (
    !isDate(a.dob) || !isDate(checkIn) || !isNum(a.weight_lbs) || !isNum(a.medication_count) || !isNum(a.hike_miles) ||
    !isYesNo(a.eats_extras) || !isYesNo(a.recall) || !isYesNo(a.house_trained) ||
    !isYesNo(a.aggression_history) || !isYesNo(a.health_concerns) ||
    (extras && (!isNum(a.fresh_food_count) || !isNum(a.topper_count)))
  ) return null;

  const lines: IntakeLine[] = [];
  const take = (label: string, points: number) => { if (points > 0) lines.push({ label, points }); };

  const fresh = extras ? a.fresh_food_count! : 0;
  const toppers = extras ? a.topper_count! : 0;
  take(plural(fresh, "refrigerated ingredient"), fresh * p.perFreshIngredient);
  take(`${plural(toppers, "topper")} or ${toppers === 1 ? "supplement" : "supplements"}`, toppers * p.perTopper);
  take(plural(a.medication_count, "medication"), a.medication_count * p.perMedication);
  if (a.aggression_history === "yes") take("Aggression history", p.aggression);
  if (a.recall === "no") take("Recall not reliable", p.noRecall);
  if (a.health_concerns === "yes") take("Health conditions or heat sensitivity", p.health);
  if (a.house_trained === "no") take("Not house trained", p.notHouseTrained);

  const band = p.hiking.find((b) => a.hike_miles! >= b.atLeastMiles) ?? p.hiking[p.hiking.length - 1];
  take(`Hikes ${a.hike_miles} ${a.hike_miles === 1 ? "mile" : "miles"}`, band.points);

  const over = Math.floor(a.weight_lbs - p.weightOverLbs);
  if (over > 0) take(`Weight ${a.weight_lbs} lb (${over} over ${p.weightOverLbs})`, over * p.perPoundOver);

  if (youngerThan(a.dob, checkIn, 6)) take("Puppy, under 6 months", p.puppyUnder6Months);
  else if (youngerThan(a.dob, checkIn, 12)) take("Puppy, 6 months to 1 year", p.puppyUnder1Year);

  const off = lines.reduce((sum, l) => sum + l.points, 0);
  return { score: Math.max(0, p.start - off), breakdown: lines };
}

// The booking form's (or My Stays') answers -> columns, shared by
// submit-booking and portal. A blank answer is null (an older booking
// page never sends these); a present-but-wrong one is named in `errors`.
// Kibble only means 0 refrigerated ingredients and 0 toppers.
export function cleanIntakeAnswers(d: Record<string, unknown>) {
  const errors: string[] = [];
  const blank = (v: unknown) => v == null || (typeof v === "string" && v.trim() === "");
  const number = (key: string, { whole = false, min = 0, above = false, max = 1000 } = {}) => {
    const v = d[key];
    if (blank(v)) return null;
    const n = Number(v);
    const ok = Number.isFinite(n) && (above ? n > min : n >= min) && n <= max && (!whole || Number.isInteger(n));
    if (!ok) { errors.push(key); return null; }
    return n;
  };
  const hike_miles = number("hikeMiles", { max: 100 });
  const weight_lbs = number("weightLbs", { above: true, max: 400 });
  const medication_count = number("medicationCount", { whole: true, max: 50 });
  let house_trained: string | null = null;
  if (!blank(d.houseTrained)) {
    if (isYesNo(d.houseTrained)) house_trained = d.houseTrained as string;
    else errors.push("houseTrained");
  }
  const extras = d.eatsExtras === "yes";
  const fresh = number("freshFoodCount", { whole: true, max: 50 });
  const toppers = number("topperCount", { whole: true, max: 50 });
  return {
    columns: {
      hike_miles, weight_lbs, medication_count, house_trained,
      fresh_food_count: d.eatsExtras === "no" ? 0 : extras ? fresh : null,
      topper_count: d.eatsExtras === "no" ? 0 : extras ? toppers : null,
    },
    errors: d.eatsExtras === "no" ? errors.filter((k) => k !== "freshFoodCount" && k !== "topperCount") : errors,
  };
}
