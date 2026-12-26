import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sessionOwnerId } from "../_shared/portalSession.ts";
import { cleanIntakeAnswers, scoreIntake } from "../_shared/intakeScore.ts";

// Handles the booking form submission. Replaces the old client-side
// `supabase.from('stays').insert([record])` call, which worked when a
// booking was one self-contained row. Since the Sept 14 dog-profiles
// reorg, a submission needs find-or-create logic (an owner by phone, each
// dog by owner+name) so returning clients update their existing profile
// instead of accumulating duplicates - that needs a SELECT, which anon
// was never granted (see the Sept 12 RLS lockdown), so it happens here
// with the service role key instead.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

// Server-side backstop for "no booking a stay in the past" - the booking
// form already validates this client-side, but that's only a UI
// convenience; this is the actual boundary since submit-booking is now
// the sole write path (anon has no direct table access at all).
//
// The server has no timezone of its own that matters here, so this uses
// the client's own timezone (sent as clientTimezone) to compute "today"
// the same way the client did, rather than defaulting to UTC - a plain
// UTC "today" would itself have exactly the bug this guards against on
// the client (see todayISO in src/App.js): in the evening Pacific time,
// UTC has already rolled to tomorrow, so a same-day booking made after
// ~5pm PDT would be wrongly rejected as "in the past".
function todayISO(clientTimezone?: string | null): string {
  if (clientTimezone) {
    try {
      // en-CA formats as YYYY-MM-DD, conveniently matching our ISO dates.
      return new Intl.DateTimeFormat("en-CA", { timeZone: clientTimezone }).format(new Date());
    } catch (_err) {
      // Unknown/invalid IANA timezone string - fall through to UTC.
    }
  }
  return new Date().toISOString().slice(0, 10);
}

interface DogInput {
  name?: string;
  breed?: string;
  dob?: string | null;
  spayNeuter?: string | null;
  aggressionHistory?: string | null;
  aggressionDetail?: string | null;
  healthConcerns?: string | null;
  healthDetail?: string | null;
  // Dec 23, 2026 - see migration 20261223000000.
  behaviors?: string | null;
  recall?: string | null;
  recallDetail?: string | null;
  eatsExtras?: string | null;
  feedingDetail?: string | null;
  // Dec 26, 2026 - the intake score's answers, see _shared/intakeScore.ts.
  // Numbers may arrive as the form's own strings.
  hikeMiles?: number | string | null;
  weightLbs?: number | string | null;
  medicationCount?: number | string | null;
  houseTrained?: string | null;
  freshFoodCount?: number | string | null;
  topperCount?: number | string | null;
  // Storage paths from the dog-photos Edge Function's own upload
  // responses (Sept 21, 2026; multiple allowed since Sept 22, 2026) -
  // optional, unlike every other field here, so a returning dog's
  // EXISTING photo set is only replaced when at least one new photo was
  // actually uploaded this time, never silently cleared just because
  // this submission didn't include any.
  photoPaths?: string[] | null;
}

interface BookingInput {
  owner?: { name?: string; phone?: string; email?: string; vetName?: string | null };
  dogs?: DogInput[];
  checkIn?: string;
  checkOut?: string;
  dropTime?: string | null;
  pickupTime?: string | null;
  notes?: string | null;
  estimatedCost?: number | null;
  signature?: string;
  clientTimezone?: string | null;
  // Exact WAIVER_SECTIONS content as shown/signed at submission time - see
  // the Sept 16, 2026 migration for why this is captured verbatim rather
  // than just trusting the current src/waiver.js at read time.
  waiverSnapshot?: unknown;
  // A date change from My Stays (Oct 30, 2026): the stay this request
  // would replace once approved, plus the client's portal session token
  // proving it's theirs - see checkDateChange below.
  replacesStayId?: string | null;
  portalToken?: string | null;
  // A new owner's meet-and-greet choices (Dec 23, 2026).
  meetGreetOptions?: Array<{ date?: string; time?: string | null }> | null;
}

const YES_NO = ["yes", "no"];

// A new owner's meet-and-greet choices: at most 2 of {date, time}. Returns
// the cleaned list, [] for none, or null if malformed.
export function cleanMeetGreet(options: unknown): Array<{ date: string; time: string | null }> | null {
  if (options == null) return [];
  if (!Array.isArray(options) || options.length > 2) return null;
  const out: Array<{ date: string; time: string | null }> = [];
  for (const o of options) {
    // deno-lint-ignore no-explicit-any
    const opt = (o ?? {}) as any;
    if (typeof opt.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(opt.date)) return null;
    const time = opt.time ? String(opt.time) : null;
    if (time !== null && !/^\d{2}:\d{2}$/.test(time)) return null;
    out.push({ date: opt.date, time });
  }
  return out;
}

function validate(body: BookingInput): string[] {
  const errors: string[] = [];
  if (!body.owner?.name?.trim()) errors.push("owner.name");
  if (!body.owner?.phone?.trim()) errors.push("owner.phone");
  if (!body.owner?.email?.trim()) errors.push("owner.email");
  if (!Array.isArray(body.dogs) || body.dogs.length === 0) {
    errors.push("dogs");
  } else {
    body.dogs.forEach((d, i) => {
      if (!d?.name?.trim()) errors.push(`dogs[${i}].name`);
      if (!d?.breed?.trim()) errors.push(`dogs[${i}].breed`);
    });
  }
  if (!body.checkIn) errors.push("checkIn");
  if (!body.checkOut) errors.push("checkOut");
  if (body.checkIn && body.checkIn < todayISO(body.clientTimezone)) errors.push("checkIn (cannot be in the past)");
  if (body.checkIn && body.checkOut && body.checkOut < body.checkIn) errors.push("checkOut (must be on or after checkIn)");
  // A same-day stay has drop-off and pick-up on the same calendar date, so
  // pick-up must actually be later in the day - see the matching check in
  // StepDates (src/App.js) for why a multi-day stay has no such constraint.
  if (
    body.checkIn && body.checkOut && body.checkIn === body.checkOut &&
    body.dropTime && body.pickupTime && body.pickupTime <= body.dropTime
  ) {
    errors.push("pickupTime (must be after dropTime for a same-day stay)");
  }
  if (!body.signature?.trim()) errors.push("signature");
  if (!Array.isArray(body.waiverSnapshot) || body.waiverSnapshot.length === 0) errors.push("waiverSnapshot");
  if (body.dogs && Array.isArray(body.dogs)) {
    body.dogs.forEach((d, i) => {
      if (d?.recall && !YES_NO.includes(d.recall)) errors.push(`dogs[${i}].recall`);
      if (d?.eatsExtras && !YES_NO.includes(d.eatsExtras)) errors.push(`dogs[${i}].eatsExtras`);
      for (const key of cleanIntakeAnswers(d as Record<string, unknown>).errors) errors.push(`dogs[${i}].${key}`);
    });
  }
  if (body.meetGreetOptions != null && cleanMeetGreet(body.meetGreetOptions) === null) errors.push("meetGreetOptions");
  return errors;
}

// A date-change request may only point at the submitter's OWN open stay:
// the portal session must be valid, the booking's phone must be that
// session's owner (the booking form's phone field is still editable), and
// the original must still be pending/approved. Checked before anything is
// written. Returns an error response, or null if it's fine.
// deno-lint-ignore no-explicit-any
async function checkDateChange(supabase: any, body: BookingInput, phone: string): Promise<Response | null> {
  const sessionOwner = await sessionOwnerId(supabase, body.portalToken, { touch: false });
  if (!sessionOwner) return json({ error: "Your login has expired. Please log in to My Stays again to change dates." }, 401);

  const { data: owners, error: ownerErr } = await supabase.from("owners").select("id").eq("phone", phone).limit(1);
  if (ownerErr) throw ownerErr;
  if (owners?.[0]?.id !== sessionOwner) {
    return json({ error: "A date change must use the phone number you log in to My Stays with." }, 400);
  }

  const { data: originals, error: stayErr } = await supabase
    .from("stays").select("id, approval_status, replaces_stay_id")
    .eq("id", body.replacesStayId).eq("owner_id", sessionOwner).limit(1);
  if (stayErr) throw stayErr;
  const original = originals?.[0];
  // A still-pending date change can't itself be changed - approving that
  // would retire only the change, leaving the real original booked.
  const isPendingChange = original?.approval_status === "pending" && original?.replaces_stay_id;
  if ((original?.approval_status !== "pending" && original?.approval_status !== "approved") || isPendingChange) {
    return json({ error: "That stay can't be changed any more. Please submit a new request instead." }, 400);
  }
  return null;
}

// The Dec 23, 2026 questions, as columns (same on dogs and stay_dogs).
function newAnswers(d: DogInput) {
  const text = (v: string | null | undefined) => (v ?? "").trim() || null;
  return {
    behaviors: text(d.behaviors),
    recall: d.recall || null,
    recall_detail: text(d.recallDetail),
    eats_extras: d.eatsExtras || null,
    feeding_detail: d.eatsExtras === "yes" ? text(d.feedingDetail) : null,
    // Dec 26, 2026 - the intake score's answers.
    ...cleanIntakeAnswers(d as Record<string, unknown>).columns,
  };
}

// Drops a blank `detailKey` from the profile update when the answer is
// still "yes" and the dog already has a note on file, so it's kept.
export function keepProfileNote(
  dogFields: Record<string, unknown>,
  existing: Record<string, unknown>,
  answerKey: string,
  detailKey: string,
) {
  if (dogFields[answerKey] === "yes" && !dogFields[detailKey] && existing[detailKey]) {
    delete dogFields[detailKey];
  }
}

export async function handleRequest(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const body: BookingInput = await req.json();
    const errors = validate(body);
    if (errors.length > 0) {
      return json({ error: `Invalid booking: ${errors.join(", ")}` }, 400);
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const phone = body.owner!.phone!.trim();
    if (body.replacesStayId) {
      const refusal = await checkDateChange(supabase, body, phone);
      if (refusal) return refusal;
    }
    const ownerFields = {
      phone,
      name: body.owner!.name!.trim(),
      email: body.owner!.email!.trim().toLowerCase(),
      vet_name: body.owner!.vetName?.trim() || null,
    };

    // Find-or-create the owner by phone.
    const { data: existingOwners, error: ownerLookupErr } = await supabase
      .from("owners").select("id").eq("phone", phone).limit(1);
    if (ownerLookupErr) throw ownerLookupErr;

    let ownerId: string;
    const isNewOwner = !(existingOwners && existingOwners.length > 0);
    if (!isNewOwner) {
      ownerId = existingOwners[0].id;
      const { error: updErr } = await supabase.from("owners").update(ownerFields).eq("id", ownerId);
      if (updErr) throw updErr;
    } else {
      const { data: insertedOwners, error: insErr } = await supabase.from("owners").insert(ownerFields).select("id");
      if (insErr) throw insErr;
      ownerId = insertedOwners[0].id;
    }

    // Find-or-create each dog by (owner, case-insensitive name) - a
    // returning dog updates its existing profile rather than duplicating.
    const { data: existingDogs, error: dogsLookupErr } = await supabase
      .from("dogs").select("id, name, photo_paths, aggression_detail, health_detail, behaviors, recall_detail, feeding_detail, hike_miles, weight_lbs, medication_count, house_trained, fresh_food_count, topper_count").eq("owner_id", ownerId);
    if (dogsLookupErr) throw dogsLookupErr;

    const dogIds: string[] = [];
    const dogNames: string[] = [];
    // The photo set actually on file for THIS booking, per dog - the
    // freshly uploaded set if any were given, else whatever a returning
    // dog already had (never cleared just because this submission
    // didn't include any), else [] for a brand-new dog with no photos
    // at all. Snapshotted onto stay_dogs below, same reasoning as every
    // other frozen field there.
    const photoPaths: string[][] = [];
    for (const d of body.dogs!) {
      const name = d.name!.trim();
      dogNames.push(name);
      // deno-lint-ignore no-explicit-any
      const match = (existingDogs || []).find((ed: any) => ed.name.toLowerCase() === name.toLowerCase());
      const dogFields: Record<string, unknown> = {
        owner_id: ownerId,
        name,
        breed: d.breed!.trim(),
        dob: d.dob || null,
        spay_neuter: d.spayNeuter || null,
        aggression_history: d.aggressionHistory || null,
        aggression_detail: d.aggressionDetail || null,
        health_concerns: d.healthConcerns || null,
        health_detail: d.healthDetail || null,
        ...newAnswers(d),
      };
      if (d.photoPaths && d.photoPaths.length > 0) dogFields.photo_paths = d.photoPaths;
      if (match) {
        // A Yes with an empty description never erases a note already on
        // the profile (Dec 23, 2026 - a quick second booking blanked
        // Loochu's). The stay's own snapshot below still records exactly
        // what was typed this time.
        keepProfileNote(dogFields, match, "aggression_history", "aggression_detail");
        keepProfileNote(dogFields, match, "health_concerns", "health_detail");
        keepProfileNote(dogFields, match, "eats_extras", "feeding_detail");
        // Text with no Yes/No in front of it - a blank never erases one on file.
        for (const key of ["behaviors", "recall_detail"] as const) {
          if (!dogFields[key] && match[key]) delete dogFields[key];
        }
        // Same for the intake answers (Dec 26, 2026) - an older booking
        // page that doesn't ask them never wipes the ones on file.
        for (const key of ["hike_miles", "weight_lbs", "medication_count", "house_trained", "fresh_food_count", "topper_count"] as const) {
          if (dogFields[key] == null && match[key] != null) delete dogFields[key];
        }
        const { error: updErr } = await supabase.from("dogs").update(dogFields).eq("id", match.id);
        if (updErr) throw updErr;
        dogIds.push(match.id);
        photoPaths.push(d.photoPaths && d.photoPaths.length > 0 ? d.photoPaths : (match.photo_paths || []));
      } else {
        const { data: insertedDogs, error: insErr } = await supabase.from("dogs").insert(dogFields).select("id");
        if (insErr) throw insErr;
        dogIds.push(insertedDogs[0].id);
        photoPaths.push(d.photoPaths || []);
      }
    }

    // The stay itself - starts 'pending' (Sept 21, 2026): every new
    // submission is a request now, not an instant booking, until admin
    // approves or denies it from the new admin Requests section.
    const { data: insertedStays, error: stayErr } = await supabase.from("stays").insert({
      owner_id: ownerId,
      check_in: body.checkIn,
      check_out: body.checkOut,
      drop_time: body.dropTime || null,
      pickup_time: body.pickupTime || null,
      notes: body.notes || null,
      estimated_cost: body.estimatedCost ?? null,
      number_of_dogs: body.dogs!.length,
      signature: body.signature!.trim(),
      client_timezone: body.clientTimezone || null,
      waiver_snapshot: body.waiverSnapshot,
      approval_status: "pending",
      replaces_stay_id: body.replacesStayId || null,
      // Only a phone that matched no owner gets its meet-and-greet saved.
      meet_greet_options: isNewOwner && (cleanMeetGreet(body.meetGreetOptions) ?? []).length > 0
        ? cleanMeetGreet(body.meetGreetOptions)
        : null,
    }).select("id, check_in, check_out, drop_time, pickup_time, estimated_cost, submitted_at, approval_status");
    if (stayErr) throw stayErr;
    const stay = insertedStays[0];

    // Link every dog on this booking to the stay, each carrying its own
    // frozen snapshot of what was declared/signed for THIS booking - see
    // the schema comment on stay_dogs. Deliberately separate from the
    // `dogs` upsert above, which keeps the dog's always-current profile.
    // Each dog's intake score (Dec 26, 2026) is worked out here, once, and
    // saved with the answers it came from - never sent back in the
    // response, which goes to the owner's own browser.
    const { error: linkErr } = await supabase.from("stay_dogs").insert(
      body.dogs!.map((d, i) => {
        const snapshot = {
          stay_id: stay.id,
          dog_id: dogIds[i],
          name: d.name!.trim(),
          breed: d.breed!.trim(),
          dob: d.dob || null,
          spay_neuter: d.spayNeuter || null,
          aggression_history: d.aggressionHistory || null,
          aggression_detail: d.aggressionDetail || null,
          health_concerns: d.healthConcerns || null,
          health_detail: d.healthDetail || null,
          ...newAnswers(d),
          photo_paths: photoPaths[i],
        };
        const intake = scoreIntake(snapshot, body.checkIn!);
        return { ...snapshot, intake_score: intake?.score ?? null, intake_breakdown: intake?.breakdown ?? null };
      })
    );
    if (linkErr) throw linkErr;

    return json({
      stay: {
        ...stay,
        owner_name: ownerFields.name,
        owner_phone: phone,
        dog_names: dogNames,
      },
    });
  } catch (err) {
    console.error("submit-booking error:", err);
    return json({ error: (err as Error).message }, 500);
  }
}

// Only actually start listening when run directly (as Supabase does in
// deployment) - not when imported by a test file.
if (import.meta.main) {
  serve(handleRequest);
}
