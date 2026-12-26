import { assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { cleanIntakeAnswers, formatIntakeLine, scoreIntake } from "./intakeScore.ts";

// Check-in for every test dog; ages below are measured to this date.
const CHECK_IN = "2027-01-15";

// A plain kibble-only, house-trained, 5-mile adult - every test dog
// starts here and overrides what differs.
const base = {
  dob: "2022-01-15",
  weight_lbs: 62,
  eats_extras: "no",
  fresh_food_count: 0,
  topper_count: 0,
  medication_count: 0,
  hike_miles: 5,
  recall: "yes",
  house_trained: "yes",
  aggression_history: "no",
  health_concerns: "no",
};

Deno.test("Maple scores 100", () => {
  const r = scoreIntake(base, CHECK_IN)!;
  assertEquals(r.score, 100);
  assertEquals(r.breakdown, []);
});

Deno.test("Bruno scores 50", () => {
  const r = scoreIntake({
    ...base, dob: "2024-01-15", weight_lbs: 95, eats_extras: "yes", fresh_food_count: 1, topper_count: 1,
    medication_count: 1, hike_miles: 3, health_concerns: "yes",
  }, CHECK_IN)!;
  assertEquals(r.score, 50);
  assertEquals(r.breakdown.map(formatIntakeLine), [
    "1 refrigerated ingredient: minus 15",
    "1 topper or supplement: minus 5",
    "1 medication: minus 5",
    "Health conditions or heat sensitivity: minus 5",
    "Hikes 3 miles: minus 5",
    "Weight 95 lb (15 over 80): minus 15",
  ]);
});

Deno.test("Pip scores 20", () => {
  const r = scoreIntake({
    ...base, dob: "2026-09-15", weight_lbs: 18, hike_miles: 0.5, recall: "no", house_trained: "no",
  }, CHECK_IN)!;
  assertEquals(r.score, 20);
  assertEquals(r.breakdown.map(formatIntakeLine), [
    "Recall not reliable: minus 15",
    "Not house trained: minus 25",
    "Hikes 0.5 miles: minus 20",
    "Puppy, under 6 months: minus 20",
  ]);
});

Deno.test("Daisy scores 30", () => {
  const r = scoreIntake({
    ...base, dob: "2018-01-15", weight_lbs: 45, eats_extras: "yes", fresh_food_count: 2, topper_count: 2,
    medication_count: 2, hike_miles: 1.5, health_concerns: "yes",
  }, CHECK_IN)!;
  assertEquals(r.score, 30);
  assertEquals(formatIntakeLine(r.breakdown[0]), "2 refrigerated ingredients: minus 30");
});

Deno.test("Rocky scores 52", () => {
  const r = scoreIntake({
    ...base, dob: "2025-01-15", weight_lbs: 88, hike_miles: 4, recall: "no", aggression_history: "yes",
  }, CHECK_IN)!;
  assertEquals(r.score, 52);
});

Deno.test("a very low profile floors at 0, not negative", () => {
  const r = scoreIntake({
    ...base, dob: "2026-11-15", weight_lbs: 150, eats_extras: "yes", fresh_food_count: 5, topper_count: 5,
    medication_count: 5, hike_miles: 0, recall: "no", house_trained: "no", aggression_history: "yes", health_concerns: "yes",
  }, CHECK_IN)!;
  assertEquals(r.score, 0);
});

Deno.test("hiking bands: 4+ none, 3-4 minus 5, 2-3 minus 10, 1-2 minus 15, under 1 minus 20", () => {
  const off = (miles: number) => 100 - scoreIntake({ ...base, hike_miles: miles }, CHECK_IN)!.score;
  assertEquals([4, 3.5, 3, 2.5, 2, 1.5, 1, 0.5, 0].map(off), [0, 5, 5, 10, 10, 15, 15, 20, 20]);
});

Deno.test("puppy rule: under 6 months minus 20, 6 months to 1 year minus 15, 1 year and up nothing", () => {
  const off = (dob: string) => 100 - scoreIntake({ ...base, dob }, CHECK_IN)!.score;
  assertEquals(off("2026-07-16"), 20); // a day short of 6 months
  assertEquals(off("2026-07-15"), 15); // exactly 6 months
  assertEquals(off("2026-01-16"), 15); // a day short of 1 year
  assertEquals(off("2026-01-15"), 0);  // exactly 1 year
});

Deno.test("kibble only counts extras as 0 even if counts were sent", () => {
  assertEquals(scoreIntake({ ...base, eats_extras: "no", fresh_food_count: 3, topper_count: 3 }, CHECK_IN)!.score, 100);
});

Deno.test("a missing answer means no score at all (older stays show Not scored)", () => {
  assertEquals(scoreIntake({ ...base, hike_miles: null }, CHECK_IN), null);
  assertEquals(scoreIntake({ ...base, house_trained: null }, CHECK_IN), null);
  assertEquals(scoreIntake({ ...base, dob: null }, CHECK_IN), null);
});

Deno.test("cleanIntakeAnswers turns form strings into columns, and kibble only into 0 extras", () => {
  const { columns, errors } = cleanIntakeAnswers({
    hikeMiles: "2.5", weightLbs: "62", medicationCount: "0", houseTrained: "yes",
    eatsExtras: "no", freshFoodCount: "", topperCount: "",
  });
  assertEquals(errors, []);
  assertEquals(columns, {
    hike_miles: 2.5, weight_lbs: 62, medication_count: 0, house_trained: "yes", fresh_food_count: 0, topper_count: 0,
  });
});

Deno.test("cleanIntakeAnswers: missing answers are null, bad ones are errors", () => {
  const missing = cleanIntakeAnswers({ eatsExtras: "yes" });
  assertEquals(missing.errors, []);
  assertEquals(missing.columns.hike_miles, null);
  assertEquals(missing.columns.fresh_food_count, null);

  const bad = cleanIntakeAnswers({
    hikeMiles: "-1", weightLbs: "0", medicationCount: "1.5", houseTrained: "maybe", eatsExtras: "yes", freshFoodCount: "x",
  });
  assertEquals(bad.errors, ["hikeMiles", "weightLbs", "medicationCount", "houseTrained", "freshFoodCount"]);
});
