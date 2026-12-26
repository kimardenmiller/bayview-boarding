import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { googleAccessToken, deleteCalendarEvent } from "../_shared/googleCalendar.ts";
import { scoreIntake } from "../_shared/intakeScore.ts";

// The admin password lives only as a Supabase secret (see `supabase secrets
// set ADMIN_PASSWORD=...`) — it is never shipped in the client JS bundle,
// unlike the old `ADMIN_PASSWORD` constant that used to live in App.js.
const ADMIN_PASSWORD = Deno.env.get("ADMIN_PASSWORD")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// Each confirmed booking gets its own Google Calendar event (Sept 25,
// 2026, on request) - deliberately NOT `!`-asserted like the vars above,
// since staging has none of these set (same pattern as its missing
// Twilio credentials - see CLAUDE.md) and should just no-op rather than
// crash this function's module load entirely. A personal Gmail account,
// not Workspace, so this uses a one-time-authorized OAuth refresh token
// (see FIXES.txt for how it was generated) rather than a service account.
const GOOGLE_CALENDAR_ID = Deno.env.get("GOOGLE_CALENDAR_ID");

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

// Since the Sept 14 dog-profiles reorg, `dogs` is the natural unit for the
// admin view (one profile, one stay history) rather than `stays` (one row
// per booking, possibly covering several dogs). This flattens the
// dogs -> stay_dogs -> stays double-embed PostgREST returns into a plain
// `stays` array per dog, sorted newest-first, and drops the join rows.
//
// Each stay_dogs row also carries its own frozen snapshot
// (name/breed/dob/spay_neuter/aggression/health) of what was declared and
// signed for that specific stay - separate from `dogs`, which is the
// dog's always-current profile. Each entry in the returned `stays` array
// is that snapshot merged with the stay's own fields (dates/cost/notes),
// so admin sees exactly what was on file at the time for any past stay,
// even if the dog's profile has since been updated by a later booking.
interface RawStayLink {
  name: string; breed: string; dob: string | null; spay_neuter: string | null;
  aggression_history: string | null; aggression_detail: string | null;
  health_concerns: string | null; health_detail: string | null;
  behaviors: string | null; recall: string | null; recall_detail: string | null;
  eats_extras: string | null; feeding_detail: string | null;
  // Dec 26, 2026 - the intake score's answers, and the score itself.
  hike_miles: number | null; weight_lbs: number | null; medication_count: number | null;
  house_trained: string | null; fresh_food_count: number | null; topper_count: number | null;
  intake_score: number | null; intake_breakdown: unknown;
  photo_paths: string[];
  stay: Record<string, unknown> | null;
}
interface RawDog {
  id: string; name: string; breed: string; dob: string | null;
  spay_neuter: string | null; aggression_history: string | null; aggression_detail: string | null;
  health_concerns: string | null; health_detail: string | null;
  admin_notes?: string | null; do_not_rebook?: boolean;
  owner: { id: string; name: string; phone: string; email: string; vet_name: string | null; daycare_enabled: boolean; daycare_rate: number | null; admin_notes?: string | null } | null;
  stay_dogs: RawStayLink[];
}

function shapeDog(d: RawDog) {
  const { stay_dogs, ...currentProfile } = d;
  const stays = (stay_dogs || [])
    .filter((sd): sd is RawStayLink & { stay: Record<string, unknown> } => !!sd.stay)
    .map((sd) => ({
      name: sd.name, breed: sd.breed, dob: sd.dob, spay_neuter: sd.spay_neuter,
      aggression_history: sd.aggression_history, aggression_detail: sd.aggression_detail,
      health_concerns: sd.health_concerns, health_detail: sd.health_detail,
      behaviors: sd.behaviors, recall: sd.recall, recall_detail: sd.recall_detail,
      eats_extras: sd.eats_extras, feeding_detail: sd.feeding_detail,
      hike_miles: sd.hike_miles, weight_lbs: sd.weight_lbs, medication_count: sd.medication_count,
      house_trained: sd.house_trained, fresh_food_count: sd.fresh_food_count, topper_count: sd.topper_count,
      intake_score: sd.intake_score ?? null, intake_breakdown: sd.intake_breakdown ?? null,
      photo_paths: sd.photo_paths || [],
      ...sd.stay,
    } as Record<string, unknown>))
    .sort((a, b) => String(b.check_in).localeCompare(String(a.check_in)));
  return { ...currentProfile, stays };
}

const DOGS_SELECT =
  "id, name, breed, dob, spay_neuter, aggression_history, aggression_detail, health_concerns, health_detail, behaviors, recall, recall_detail, eats_extras, feeding_detail, hike_miles, weight_lbs, medication_count, house_trained, fresh_food_count, topper_count, admin_notes, do_not_rebook, owner:owners(id, name, phone, email, vet_name, daycare_enabled, daycare_rate, admin_notes), stay_dogs(name, breed, dob, spay_neuter, aggression_history, aggression_detail, health_concerns, health_detail, behaviors, recall, recall_detail, eats_extras, feeding_detail, hike_miles, weight_lbs, medication_count, house_trained, fresh_food_count, topper_count, intake_score, intake_breakdown, photo_paths, stay:stays(id, check_in, check_out, drop_time, pickup_time, notes, estimated_cost, number_of_dogs, submitted_at, waiver_snapshot, billed_at, paid_at, approval_status, approved_at, denied_at, denial_reason, replaces_stay_id, cancelled_at, cancelled_by, cancellation_fee, cancellation_fee_waived_at, statement_id, stay_type, day_rate, waiver_stay_id, meet_greet_options, extra_charges))";

// A request's extra charge lines (Dec 23, 2026), checked and tidied: at
// most 10, each a description, an amount per day (cents kept) and a whole
// number of days. null if anything is off.
export interface ExtraCharge { description: string; perDay: number; days: number }
export function cleanExtraCharges(lines: unknown): ExtraCharge[] | null {
  if (lines == null) return [];
  if (!Array.isArray(lines) || lines.length > 10) return null;
  const out: ExtraCharge[] = [];
  for (const l of lines) {
    // deno-lint-ignore no-explicit-any
    const line = (l ?? {}) as any;
    const description = String(line.description ?? "").trim();
    const perDay = Number(line.perDay);
    const days = Number(line.days);
    if (!description || description.length > 120) return null;
    if (!Number.isFinite(perDay) || perDay < 0 || perDay > 1000) return null;
    if (!Number.isInteger(days) || days < 1 || days > 365) return null;
    out.push({ description, perDay: Math.round(perDay * 100) / 100, days });
  }
  return out;
}
export function extraChargesTotal(lines: ExtraCharge[]): number {
  return Math.round(lines.reduce((sum, l) => sum + l.perDay * l.days, 0) * 100) / 100;
}

const DOG_PHOTOS_BUCKET = "dog-photos";
// A dog photo's Storage bucket is private (see the Sept 21, 2026
// migration) - a raw path alone isn't viewable, so every stay entry's
// photo_paths (plural since Sept 22, 2026 - a dog can have more than
// one) gets resolved to signed URLs (photoUrls) before the response
// goes out. 1 hour is plenty for one admin session; a fresh batch is
// generated on every fetchDogsAndTotals call (every login, and after
// every action), so there's no need to track/renew expiry.
const SIGNED_URL_TTL_SECONDS = 60 * 60;

// Best-effort throughout, same reasoning as notifyOwnersOfClientText
// (send-confirmation): a calendar hiccup should never block approving a
// stay or saving a date/time correction. googleAccessToken lives in
// _shared/googleCalendar.ts (Oct 29, 2026) - portal needs it too.

interface CalendarEventDetails {
  dogNames: string[];
  ownerName: string;
  ownerPhone: string;
  checkIn: string;
  checkOut: string;
  dropTime: string | null;
  pickupTime: string | null;
}

// check_out's calendar day is exclusive on an all-day (date-only) Google
// event - a stay spanning check_in through check_out inclusive (the dog
// is there for part of check_out too, until pickup) needs end.date one
// day past check_out, or the last day wouldn't show as occupied at all.
function addDaysToDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function addMinutesToTime(time: string, minutes: number): string {
  const [h, m, s] = time.split(":").map(Number);
  const total = h * 60 + m + minutes;
  const hh = String(Math.floor(total / 60) % 24).padStart(2, "0");
  const mm = String(total % 60).padStart(2, "0");
  return `${hh}:${mm}:${String(s ?? 0).padStart(2, "0")}`;
}

// Three separate events per stay (Sept 25, 2026, on request - "add the
// event as an all-day event + add a 30m event for pickup and drop"): an
// all-day block for the whole boarding duration (easier to scan at a
// glance than a single timed event spanning the whole stay), plus a
// 30-minute event each for the actual drop-off/pickup moments, using
// the real times from the booking. Falls back to 9am for either time if
// somehow missing (shouldn't happen - both are required by the booking
// form).
// Google Calendar's PATCH is a merge, not a replace, at the field level
// INSIDE start/end too (confirmed live, Sept 26, 2026 - every existing
// stay's all-day PATCH failed with "Invalid start time" once this
// shipped): sending `start: {date: ...}` over an event whose start
// still has dateTime/timeZone from its old timed form leaves those
// stale fields in place instead of clearing them, and an event with
// BOTH date and dateTime set is invalid. Every body below explicitly
// nulls out the field(s) that type does NOT use, so a PATCH actually
// clears the other representation instead of merging into an invalid
// mixed state. Harmless on a plain create (a null field there is just
// absent). Every body also pins status: "confirmed" (Sept 26, 2026,
// confirmed live - deleting an event through the Google Calendar UI
// doesn't purge it right away, it just sets status: "cancelled" while
// leaving the event fully gettable/patchable for a while; a PATCH that
// never mentions status leaves it cancelled - invisible on the
// calendar - even though the request itself succeeds with a 200 and no
// error at all, so this was silently no-op'ing on exactly the stay
// someone had just deleted) - explicitly un-cancels it back to a normal
// visible event on every sync, not just on first create.
function allDayEventBody(d: CalendarEventDetails) {
  return {
    summary: `${d.dogNames.join(" & ")} — Bayview Boarding`,
    description: `Owner: ${d.ownerName} (${d.ownerPhone})`,
    status: "confirmed",
    start: { date: d.checkIn, dateTime: null, timeZone: null },
    end: { date: addDaysToDate(d.checkOut, 1), dateTime: null, timeZone: null },
  };
}

function dropoffEventBody(d: CalendarEventDetails) {
  const drop = (d.dropTime || "09:00:00").slice(0, 8);
  return {
    summary: `${d.dogNames.join(" & ")} — Drop-off`,
    description: `Owner: ${d.ownerName} (${d.ownerPhone})`,
    status: "confirmed",
    start: { dateTime: `${d.checkIn}T${drop}`, timeZone: "America/Los_Angeles", date: null },
    end: { dateTime: `${d.checkIn}T${addMinutesToTime(drop, 30)}`, timeZone: "America/Los_Angeles", date: null },
  };
}

function pickupEventBody(d: CalendarEventDetails) {
  const pickup = (d.pickupTime || "09:00:00").slice(0, 8);
  return {
    summary: `${d.dogNames.join(" & ")} — Pickup`,
    description: `Owner: ${d.ownerName} (${d.ownerPhone})`,
    status: "confirmed",
    start: { dateTime: `${d.checkOut}T${pickup}`, timeZone: "America/Los_Angeles", date: null },
    end: { dateTime: `${d.checkOut}T${addMinutesToTime(pickup, 30)}`, timeZone: "America/Los_Angeles", date: null },
  };
}

// A daycare day (Dec 9, 2026) gets one timed event, drop-off to pickup,
// instead of boarding's three. Kept in the drop-off event column, so
// cancelling it (removeStayFromCalendar) needs nothing special.
function daycareEventBody(d: CalendarEventDetails) {
  const drop = (d.dropTime || "09:00:00").slice(0, 8);
  const pickup = (d.pickupTime || "17:00:00").slice(0, 8);
  return {
    summary: `${d.dogNames.join(" & ")} — Daycare`,
    description: `Owner: ${d.ownerName} (${d.ownerPhone})`,
    status: "confirmed",
    start: { dateTime: `${d.checkIn}T${drop}`, timeZone: "America/Los_Angeles", date: null },
    end: { dateTime: `${d.checkIn}T${pickup}`, timeZone: "America/Los_Angeles", date: null },
  };
}

// Returns the new event's id, or null if creation failed for any reason
// (including simply not being configured, e.g. on staging) - callers
// store this on the stay only when it's non-null.
async function createCalendarEvent(body: Record<string, unknown>): Promise<string | null> {
  try {
    const accessToken = await googleAccessToken();
    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(GOOGLE_CALENDAR_ID ?? "")}/events`,
      {
        method: "POST",
        headers: { "Authorization": `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    const data = await res.json();
    if (!res.ok) throw new Error(`Google Calendar event creation failed: ${JSON.stringify(data)}`);
    return data.id as string;
  } catch (err) {
    console.error("createCalendarEvent error:", err);
    return null;
  }
}

// "updated" on success. "not-found" specifically means Google returned
// 404/410 for this event id - i.e. it was deleted directly in Google
// Calendar (not through this app), and syncStayCalendarEvent's caller
// should treat it as if it never existed and create a fresh one, rather
// than leaving the stay stuck pointing at a dead id forever. "failed"
// covers everything else (network error, bad credentials, Google down)
// - deliberately NOT treated as "recreate", since a transient failure
// on the PATCH doesn't mean the original event is actually gone, and
// blindly recreating on every kind of failure risks a duplicate event
// sitting next to the still-very-much-real original.
async function updateCalendarEvent(eventId: string, body: Record<string, unknown>): Promise<"updated" | "not-found" | "failed"> {
  try {
    const accessToken = await googleAccessToken();
    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(GOOGLE_CALENDAR_ID ?? "")}/events/${encodeURIComponent(eventId)}`,
      {
        method: "PATCH",
        headers: { "Authorization": `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    if (res.status === 404 || res.status === 410) return "not-found";
    const data = await res.json();
    if (!res.ok) throw new Error(`Google Calendar event update failed: ${JSON.stringify(data)}`);
    return "updated";
  } catch (err) {
    console.error("updateCalendarEvent error:", err);
    return "failed";
  }
}

// Same fixed-business-timezone reasoning as send-reminders/send-pickup-
// reminders - there's no "visitor" here, just an admin action, and a
// plain Date.toISOString() would drift to UTC's own date near midnight.
function todayInBusinessTimezone(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
}

// Row shape for syncStayCalendarEvent's own lookup below - Supabase-js
// can't infer this from the select string alone, same reasoning as
// RawDog/RawStayLink above.
interface StayCalendarRow {
  calendar_allday_event_id: string | null;
  calendar_dropoff_event_id: string | null;
  calendar_pickup_event_id: string | null;
  check_in: string;
  check_out: string;
  drop_time: string | null;
  pickup_time: string | null;
  stay_type?: string | null;
  stay_dogs: Array<{ name: string; dogs: { owner: { name: string; phone: string } | null } | null }>;
}

export async function handleRequest(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const { password, action, stayId, stayIds, checkIn, checkOut, dropTime, pickupTime, estimatedCost, denialReason, cancellationFee } = body as {
      password?: string; action?: string; stayId?: string; stayIds?: unknown;
      checkIn?: string; checkOut?: string; dropTime?: string | null; pickupTime?: string | null;
      estimatedCost?: number; denialReason?: string | null; cancellationFee?: unknown;
    };
    // A list of stay ids (billStatement, markPaid for a statement).
    const idList = Array.isArray(stayIds) ? stayIds.filter((v): v is string => typeof v === "string" && !!v) : [];

    if (password !== ADMIN_PASSWORD) {
      return json({ error: "Incorrect password" }, 401);
    }

    // Service role key bypasses RLS — safe here because we've already
    // verified the password above, server-side.
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // Shared by the plain read and the tail end of billStay - both return
    // the same {dogs, totalStays} shape, so a write can just hand back
    // the fresh state rather than the client patching its own copy.
    async function fetchDogsAndTotals() {
      const [dogsResult, staysResult] = await Promise.all([
        supabase.from("dogs").select(DOGS_SELECT),
        // Total signed agreements on file is a count of stays (bookings),
        // not of dogs - a 2-dog booking is still one signature.
        supabase.from("stays").select("id", { count: "exact", head: true }),
      ]);
      if (dogsResult.error) throw dogsResult.error;
      if (staysResult.error) throw staysResult.error;
      const dogs = (dogsResult.data as unknown as RawDog[]).map(shapeDog);

      // Batch-sign every distinct photo referenced anywhere in the
      // response in one call, rather than one round-trip per photo.
      const paths = new Set<string>();
      for (const dog of dogs) {
        for (const stay of dog.stays) {
          const stayPaths = (stay as Record<string, unknown>).photo_paths;
          if (Array.isArray(stayPaths)) for (const p of stayPaths) if (typeof p === "string" && p) paths.add(p);
        }
      }
      const urlByPath = new Map<string, string | null>();
      if (paths.size > 0) {
        const { data: signed, error: signErr } = await supabase.storage
          .from(DOG_PHOTOS_BUCKET)
          .createSignedUrls([...paths], SIGNED_URL_TTL_SECONDS);
        if (signErr) throw signErr;
        for (const s of signed ?? []) urlByPath.set(s.path ?? "", s.signedUrl);
      }
      // Always set photoUrls (defaulting []), on every stay, regardless
      // of whether any photo exists anywhere - never left undefined. A
      // path that failed to sign (shouldn't happen, but createSignedUrls
      // can return an error per-path) is dropped rather than surfaced as
      // a broken image.
      for (const dog of dogs) {
        for (const stay of dog.stays) {
          const s = stay as Record<string, unknown>;
          const stayPaths = Array.isArray(s.photo_paths) ? s.photo_paths as string[] : [];
          s.photoUrls = stayPaths.map((p) => urlByPath.get(p)).filter((u): u is string => !!u);
        }
      }

      return { dogs, totalStays: staysResult.count ?? 0 };
    }

    // Shared by approveStay (creates the event, the "confirmed booking"
    // moment) and billStay/editStay (updates it in place if dates/times
    // were corrected afterward) - looks up whatever calendar_event_id/
    // dog names/owner info/current dates-times are on file for the stay
    // right now, rather than trusting whatever the client happened to
    // send, since a correction might only be touching one field. Nested
    // here (not top-level) so it closes over `supabase`, same as
    // fetchDogsAndTotals above - passing the client as a parameter hits
    // a real TypeScript generic-mismatch wall (its inferred type doesn't
    // structurally match its own declared return type once re-imported
    // as a standalone annotation).
    // Returns whether anything was actually created/recreated (never
    // true for a plain update-in-place) - callers that sync a whole
    // batch (backfillCalendarEvents) use this to report how many stays
    // genuinely needed fixing, rather than just how many were checked.
    async function syncStayCalendarEvent(stayId: string, opts: { createIfMissing: boolean }): Promise<boolean> {
      const { data, error } = await supabase
        .from("stays")
        .select("calendar_allday_event_id, calendar_dropoff_event_id, calendar_pickup_event_id, check_in, check_out, drop_time, pickup_time, stay_type, stay_dogs(name, dogs(owner:owners(name, phone)))")
        .eq("id", stayId)
        .single();
      if (error || !data) {
        console.error("syncStayCalendarEvent: couldn't load stay", error);
        return false;
      }
      const stay = data as unknown as StayCalendarRow;
      const dogNames = stay.stay_dogs.map((sd) => sd.name);
      const owner = stay.stay_dogs[0]?.dogs?.owner;
      if (dogNames.length === 0 || !owner) return false; // shouldn't happen - defensive only

      const details: CalendarEventDetails = {
        dogNames,
        ownerName: owner.name,
        ownerPhone: owner.phone,
        checkIn: stay.check_in,
        checkOut: stay.check_out,
        dropTime: stay.drop_time,
        pickupTime: stay.pickup_time,
      };

      // Three independent events per stay - each is synced on its own
      // (an old stay that only ever got the all-day event, from before
      // drop-off/pickup existed, gets just those two created here
      // rather than needing its own separate migration path).
      // A daycare day has just one event (see daycareEventBody).
      const events: Array<{ existingId: string | null; body: Record<string, unknown>; column: string }> =
        stay.stay_type === "daycare"
          ? [{ existingId: stay.calendar_dropoff_event_id, body: daycareEventBody(details), column: "calendar_dropoff_event_id" }]
          : [
            { existingId: stay.calendar_allday_event_id, body: allDayEventBody(details), column: "calendar_allday_event_id" },
            { existingId: stay.calendar_dropoff_event_id, body: dropoffEventBody(details), column: "calendar_dropoff_event_id" },
            { existingId: stay.calendar_pickup_event_id, body: pickupEventBody(details), column: "calendar_pickup_event_id" },
          ];
      const patch: Record<string, string> = {};
      for (const ev of events) {
        if (ev.existingId) {
          const result = await updateCalendarEvent(ev.existingId, ev.body);
          if (result === "not-found") {
            // The id on file no longer resolves to a real event -
            // someone deleted it directly in Google Calendar. Recreate
            // it fresh (regardless of opts.createIfMissing - the event
            // really is missing now, whatever mode this sync run is in)
            // rather than leaving the stay stuck pointing at a dead id
            // forever with no way to self-heal.
            const eventId = await createCalendarEvent(ev.body);
            if (eventId) patch[ev.column] = eventId;
          }
        } else if (opts.createIfMissing) {
          const eventId = await createCalendarEvent(ev.body);
          if (eventId) patch[ev.column] = eventId;
        }
      }
      if (Object.keys(patch).length > 0) {
        const { error: patchErr } = await supabase.from("stays").update(patch).eq("id", stayId);
        if (patchErr) console.error("syncStayCalendarEvent: failed to save calendar event ids", patchErr);
        return true;
      }
      return false;
    }

    // A client's date change from My Stays (Oct 30, 2026) is a new
    // request carrying replaces_stay_id. Approving it is what retires the
    // original: cancelled with NO fee (a date change never incurs one),
    // off the calendar. Only if the original is still pending/approved -
    // if the client already cancelled it, or it was denied, leave it be.
    // No text: the new stay's confirmation text already tells the client.
    async function retireReplacedStay(newStayId: string) {
      const { data: current, error: currentErr } = await supabase
        .from("stays").select("replaces_stay_id").eq("id", newStayId).single();
      if (currentErr) throw currentErr;
      const originalId = (current as { replaces_stay_id: string | null }).replaces_stay_id;
      if (!originalId) return;

      const { data: retired, error: retireErr } = await supabase.from("stays")
        .update({ approval_status: "cancelled", cancelled_at: new Date().toISOString(), cancellation_fee: 0 })
        .eq("id", originalId).in("approval_status", ["pending", "approved"])
        .select("id");
      if (retireErr) throw retireErr;
      if (!retired?.length) return;
      await removeStayFromCalendar(originalId);
    }

    // Deletes a just-cancelled stay's 3 calendar events, best-effort -
    // only the ids actually deleted get cleared, so a failed delete still
    // leaves a trail to the stale event. Shared by retireReplacedStay and
    // cancelStay.
    async function removeStayFromCalendar(id: string) {
      const { data: row, error: rowErr } = await supabase.from("stays")
        .select("calendar_allday_event_id, calendar_dropoff_event_id, calendar_pickup_event_id")
        .eq("id", id).single();
      if (rowErr) { console.error("admin-data: couldn't read a cancelled stay's calendar ids", rowErr); return; }
      const cleared: Record<string, null> = {};
      for (const column of ["calendar_allday_event_id", "calendar_dropoff_event_id", "calendar_pickup_event_id"]) {
        const eventId = (row as Record<string, string | null>)[column];
        if (eventId && await deleteCalendarEvent(eventId)) cleared[column] = null;
      }
      if (Object.keys(cleared).length > 0) {
        const { error: clearErr } = await supabase.from("stays").update(cleared).eq("id", id);
        if (clearErr) console.error("admin-data: deleted a cancelled stay's events but couldn't clear their ids", clearErr);
      }
    }

    // Shared by bookDaycare and bookStay: an admin-booked stay has no
    // signature of its own - it's signed "Booked by admin" and points
    // (waiver_stay_id) at the owner's most recent stay with a signed
    // waiver. Loads the owner's chosen dogs and that waiver stay, or
    // returns an error Response.
    const isTime = (v: unknown) => typeof v === "string" && /^\d{2}:\d{2}(:\d{2})?$/.test(v);
    const isDate = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
    async function loadAdminBooking(ownerId: string, ids: string[]): Promise<
      { error: Response } | { dogs: Array<Record<string, unknown>>; waiverStayId: string }
    > {
      const { data: dogRows, error: dogsErr } = await supabase.from("dogs")
        .select("id, name, breed, dob, spay_neuter, aggression_history, aggression_detail, health_concerns, health_detail, behaviors, recall, recall_detail, eats_extras, feeding_detail, hike_miles, weight_lbs, medication_count, house_trained, fresh_food_count, topper_count, photo_paths")
        .eq("owner_id", ownerId).in("id", ids);
      if (dogsErr) throw dogsErr;
      const dogs = (dogRows ?? []) as Array<Record<string, unknown>>;
      if (dogs.length !== ids.length) return { error: json({ error: "Those dogs don't all belong to this owner." }, 400) };

      const { data: waiverRows, error: waiverErr } = await supabase.from("stays")
        .select("id").eq("owner_id", ownerId).eq("stay_type", "boarding").not("waiver_snapshot", "is", null)
        .order("submitted_at", { ascending: false }).limit(1);
      if (waiverErr) throw waiverErr;
      const waiverStayId = (waiverRows ?? [])[0]?.id as string | undefined;
      if (!waiverStayId) return { error: json({ error: "This owner has no signed waiver on file yet - they need to book a stay first." }, 409) };
      return { dogs, waiverStayId };
    }

    // Inserts an admin-booked, already-approved stay, freezes each dog's
    // current profile onto it like a booking does, and creates its
    // calendar event(s). Returns the new stay's id.
    async function insertAdminStay(fields: Record<string, unknown>, dogs: Array<Record<string, unknown>>, waiverStayId: string): Promise<string> {
      const { data: inserted, error: insertErr } = await supabase.from("stays").insert({
        ...fields,
        number_of_dogs: dogs.length,
        signature: "Booked by admin",
        approval_status: "approved",
        approved_at: new Date().toISOString(),
        waiver_stay_id: waiverStayId,
      }).select("id");
      if (insertErr) throw insertErr;
      const newStayId = (inserted as { id: string }[])[0].id;

      const { error: linkErr } = await supabase.from("stay_dogs").insert(dogs.map((d) => {
        const snapshot = {
          stay_id: newStayId, dog_id: d.id, name: d.name, breed: d.breed, dob: d.dob, spay_neuter: d.spay_neuter,
          aggression_history: d.aggression_history, aggression_detail: d.aggression_detail,
          health_concerns: d.health_concerns, health_detail: d.health_detail,
          behaviors: d.behaviors, recall: d.recall, recall_detail: d.recall_detail,
          eats_extras: d.eats_extras, feeding_detail: d.feeding_detail,
          hike_miles: d.hike_miles, weight_lbs: d.weight_lbs, medication_count: d.medication_count,
          house_trained: d.house_trained, fresh_food_count: d.fresh_food_count, topper_count: d.topper_count,
          photo_paths: Array.isArray(d.photo_paths) ? d.photo_paths : [],
        };
        // Scored like a request (Dec 26, 2026), from the profile as it is today.
        // deno-lint-ignore no-explicit-any
        const intake = scoreIntake(snapshot as any, String(fields.check_in));
        return { ...snapshot, intake_score: intake?.score ?? null, intake_breakdown: intake?.breakdown ?? null };
      }));
      if (linkErr) throw linkErr;

      await syncStayCalendarEvent(newStayId, { createIfMissing: true });
      return newStayId;
    }

    const cleanNotes = (notes: unknown) => (typeof notes === "string" && notes.trim() ? notes.trim() : null);
    const pickDogIds = (dogIds: unknown) =>
      Array.isArray(dogIds) ? [...new Set(dogIds.filter((v): v is string => typeof v === "string" && !!v))] : [];

    // Books a daycare day for an owner (Dec 9, 2026) - admin only, and
    // only for an owner whose Daycare enabled switch is on. Saved as an
    // approved stay right away (an admin booked it, there's nothing to
    // approve), with no texts at all. The rate (the owner's own, else the
    // default from Pricing) is saved on the stay as day_rate, and the
    // cost is that rate x the dogs with the usual multi-dog discount.
    // Returns an error Response, or null on success.
    async function bookDaycare(b: Record<string, unknown>): Promise<Response | null> {
      const { ownerId, dogIds, date, dropTime: start, pickupTime: end, notes } = b;
      if (typeof ownerId !== "string" || !ownerId) return json({ error: "ownerId is required" }, 400);
      const ids = pickDogIds(dogIds);
      if (ids.length === 0) return json({ error: "Pick at least one dog." }, 400);
      if (!isDate(date)) return json({ error: "Pick a date." }, 400);
      if (!isTime(start) || !isTime(end)) return json({ error: "Enter a start and end time." }, 400);
      if (String(end).slice(0, 5) <= String(start).slice(0, 5)) return json({ error: "The end time must be after the start time." }, 400);

      const { data: ownerRows, error: ownerErr } = await supabase.from("owners")
        .select("id, daycare_enabled, daycare_rate").eq("id", ownerId).limit(1);
      if (ownerErr) throw ownerErr;
      const owner = (ownerRows ?? [])[0] as { id: string; daycare_enabled: boolean; daycare_rate: number | null } | undefined;
      if (!owner) return json({ error: "Owner not found." }, 404);
      if (!owner.daycare_enabled) return json({ error: "Daycare is off for this owner. Turn it on from their page first." }, 403);

      const loaded = await loadAdminBooking(ownerId, ids);
      if ("error" in loaded) return loaded.error;

      const { data: settingsRow, error: settingsErr } = await supabase.from("settings")
        .select("daycare_rate, multi_dog_discount").limit(1).single();
      if (settingsErr) throw settingsErr;
      const { daycare_rate: defaultRate, multi_dog_discount: discount } = settingsRow as { daycare_rate: number; multi_dog_discount: number };
      const rate = Number(owner.daycare_rate ?? defaultRate);
      const multiplier = 1 + (ids.length - 1) * (1 - Number(discount));
      const cost = Math.round(rate * multiplier * 100) / 100;

      await insertAdminStay({
        owner_id: ownerId,
        check_in: date,
        check_out: date,
        drop_time: start,
        pickup_time: end,
        notes: cleanNotes(notes),
        estimated_cost: cost,
        stay_type: "daycare",
        day_rate: rate,
      }, loaded.dogs, loaded.waiverStayId);
      return null;
    }

    // Books an overnight (boarding) stay for an owner (Dec 14, 2026 -
    // Suggested by Estee). Any owner with a signed waiver on file. Saved
    // approved right away with its 3 calendar events, priced like any
    // boarding stay: the cost comes from the admin's own form (the same
    // calcCostBreakdown math as everywhere else), not recomputed here,
    // same as editStay/billStay. The confirmation text is sent by the
    // panel AFTER this succeeds (the stay has to exist first); the 24-hour
    // and 2-hour reminders then come from the cron like any approved stay.
    // Returns { error } or { stayId }.
    async function bookStay(b: Record<string, unknown>): Promise<{ error: Response } | { stayId: string }> {
      const { ownerId, dogIds, checkIn, checkOut, dropTime, pickupTime, estimatedCost, notes } = b;
      if (typeof ownerId !== "string" || !ownerId) return { error: json({ error: "ownerId is required" }, 400) };
      const ids = pickDogIds(dogIds);
      if (ids.length === 0) return { error: json({ error: "Pick at least one dog." }, 400) };
      if (!isDate(checkIn) || !isDate(checkOut)) return { error: json({ error: "Pick a drop-off and pickup date." }, 400) };
      if (!isTime(dropTime) || !isTime(pickupTime)) return { error: json({ error: "Enter a drop-off and pickup time." }, 400) };
      const dropAt = `${checkIn}T${String(dropTime).slice(0, 5)}`;
      const pickAt = `${checkOut}T${String(pickupTime).slice(0, 5)}`;
      if (pickAt <= dropAt) return { error: json({ error: "Pickup must be after drop-off." }, 400) };
      if (typeof estimatedCost !== "number" || !Number.isFinite(estimatedCost) || estimatedCost < 0) {
        return { error: json({ error: "The cost must be a number." }, 400) };
      }

      const { data: ownerRows, error: ownerErr } = await supabase.from("owners").select("id").eq("id", ownerId).limit(1);
      if (ownerErr) throw ownerErr;
      if (!(ownerRows ?? [])[0]) return { error: json({ error: "Owner not found." }, 404) };

      const loaded = await loadAdminBooking(ownerId, ids);
      if ("error" in loaded) return loaded;

      const stayId = await insertAdminStay({
        owner_id: ownerId,
        check_in: checkIn,
        check_out: checkOut,
        drop_time: dropTime,
        pickup_time: pickupTime,
        notes: cleanNotes(notes),
        estimated_cost: Math.round(estimatedCost * 100) / 100,
        stay_type: "boarding",
      }, loaded.dogs, loaded.waiverStayId);
      return { stayId };
    }

    // Change log (Dec 24, 2026): dated notes about what changed, shown at
    // the top of admin's Updates tab, newest first. Each action answers
    // with the whole list, never the dogs payload.
    if (action === "listChangeLog" || action === "addChangeLog" || action === "editChangeLog" || action === "deleteChangeLog") {
      const { id, entryDate, text } = body as { id?: unknown; entryDate?: unknown; text?: unknown };
      const clean = (): { entry_date: string; text: string } | string => {
        if (typeof entryDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(entryDate)) return "Pick a date";
        const t = typeof text === "string" ? text.trim() : "";
        if (!t) return "Type what changed";
        if (t.length > 1000) return "Keep it under 1,000 characters";
        return { entry_date: entryDate, text: t };
      };
      if (action !== "listChangeLog" && action !== "addChangeLog" && (typeof id !== "string" || !id)) {
        return json({ error: "id is required" }, 400);
      }
      if (action === "addChangeLog" || action === "editChangeLog") {
        const row = clean();
        if (typeof row === "string") return json({ error: row }, 400);
        const { error: writeErr } = action === "addChangeLog"
          ? await supabase.from("change_log").insert(row)
          : await supabase.from("change_log").update({ ...row, updated_at: new Date().toISOString() }).eq("id", id as string);
        if (writeErr) throw writeErr;
      } else if (action === "deleteChangeLog") {
        const { error: delErr } = await supabase.from("change_log").delete().eq("id", id as string);
        if (delErr) throw delErr;
      }
      const { data: entries, error: listErr } = await supabase.from("change_log")
        .select("id, entry_date, text, created_at")
        .order("entry_date", { ascending: false }).order("created_at", { ascending: false });
      if (listErr) throw listErr;
      return json({ changeLog: entries ?? [] });
    }

    // A cancelled stay's dates/cost are a closed record now, and its
    // calendar events were deleted on cancel - billStay/editStay's
    // calendar re-sync would otherwise quietly recreate them (Oct 29,
    // 2026). Its fee has its own actions below instead.
    // A daycare day (Dec 9, 2026) is always one date: check-out follows
    // check-in.
    let isDaycare = false;
    if ((action === "billStay" || action === "editStay") && stayId) {
      const { data: current, error: currentErr } = await supabase
        .from("stays").select("approval_status, stay_type").eq("id", stayId).single();
      if (currentErr) throw currentErr;
      if ((current as { approval_status: string }).approval_status === "cancelled") {
        return json({ error: "This stay was cancelled - bill or waive its cancellation fee instead." }, 400);
      }
      isDaycare = (current as { stay_type?: string }).stay_type === "daycare";
    }

    if (action === "billStay") {
      // "Review and edit, then send the bill" (Sept 17, 2026) - any of
      // the date/time/cost fields the admin corrected are saved here
      // alongside marking the stay billed; the actual SMS send is a
      // separate client-side call to send-confirmation (this function
      // doesn't talk to Twilio), same as the original per-dog billing flow.
      if (!stayId) return json({ error: "stayId is required" }, 400);
      const patch: Record<string, unknown> = { billed_at: new Date().toISOString() };
      if (checkIn !== undefined) patch.check_in = checkIn;
      if (checkOut !== undefined) patch.check_out = checkOut;
      if (isDaycare && checkIn !== undefined) patch.check_out = checkIn;
      if (dropTime !== undefined) patch.drop_time = dropTime;
      if (pickupTime !== undefined) patch.pickup_time = pickupTime;
      if (estimatedCost !== undefined) patch.estimated_cost = estimatedCost;

      const { error: updateErr } = await supabase.from("stays").update(patch).eq("id", stayId);
      if (updateErr) throw updateErr;
      // Keep an already-created calendar event in sync with a corrected
      // date/time (Sept 25, 2026) - a cost-only correction doesn't touch
      // the calendar at all, and a stay with no event yet (createIfMissing:
      // false) is simply left alone here, same as it always was.
      if (checkIn !== undefined || checkOut !== undefined || dropTime !== undefined || pickupTime !== undefined) {
        await syncStayCalendarEvent(stayId, { createIfMissing: false });
      }
    } else if (action === "editStay") {
      // Lets admin correct a request's dates/times/estimated cost before
      // deciding to approve or deny it (Sept 24, 2026, on request -
      // "allow editing of the stay while it is still in the request
      // stage"). Deliberately never touches billed_at or approval_status
      // - unlike billStay above, this is a plain field correction, not a
      // decision or a bill; the stay stays exactly as pending/approved/
      // whatever it already was afterward.
      if (!stayId) return json({ error: "stayId is required" }, 400);
      const patch: Record<string, unknown> = {};
      if (checkIn !== undefined) patch.check_in = checkIn;
      if (checkOut !== undefined) patch.check_out = checkOut;
      if (isDaycare && checkIn !== undefined) patch.check_out = checkIn;
      if (dropTime !== undefined) patch.drop_time = dropTime;
      if (pickupTime !== undefined) patch.pickup_time = pickupTime;
      if (estimatedCost !== undefined) patch.estimated_cost = estimatedCost;

      const { error: updateErr } = await supabase.from("stays").update(patch).eq("id", stayId);
      if (updateErr) throw updateErr;
      if (checkIn !== undefined || checkOut !== undefined || dropTime !== undefined || pickupTime !== undefined) {
        await syncStayCalendarEvent(stayId, { createIfMissing: false });
      }
    } else if (action === "approveStay") {
      // The client-side flow (App.js) sends the real confirmation text
      // FIRST, then calls this - same "action means it actually went
      // out" ordering as billStay (Sept 21, 2026).
      if (!stayId) return json({ error: "stayId is required" }, 400);
      const { error: updateErr } = await supabase.from("stays")
        .update({ approval_status: "approved", approved_at: new Date().toISOString() })
        .eq("id", stayId);
      if (updateErr) throw updateErr;
      // "Each confirmed booking goes onto my calendar" (Sept 25, 2026, on
      // request) - this IS the confirmed-booking moment, so always
      // create an event here, best-effort (see syncStayCalendarEvent).
      await syncStayCalendarEvent(stayId, { createIfMissing: true });
      await retireReplacedStay(stayId);
    } else if (action === "denyStay") {
      if (!stayId) return json({ error: "stayId is required" }, 400);
      const { error: updateErr } = await supabase.from("stays")
        .update({
          approval_status: "denied",
          denied_at: new Date().toISOString(),
          denial_reason: denialReason?.trim() || null,
        })
        .eq("id", stayId);
      if (updateErr) throw updateErr;
    } else if (action === "backfillCalendarEvents") {
      // Resyncs every approved, not-yet-over stay's calendar events
      // (Sept 25-26, 2026, on request - "can we update the calendar
      // with existing stays?", then "does not seem to be working" once
      // an already-synced-but-wrong-format stay turned out to be
      // invisible to this action). Deliberately NOT scoped to "missing
      // an event id" any more - a stay can have all 3 ids on file and
      // still need fixing (its all-day event was created before the
      // Sept 25 all-day/drop-off/pickup split and is still the old
      // single timed event; or someone deleted an event directly in
      // Google Calendar without clearing the id here) - syncStayCalendarEvent
      // itself decides what actually needs creating vs just updating vs
      // recreating a deleted one (see its own "not-found" handling
      // above), so this just needs to call it for every candidate stay.
      // Scoped to check_out >= today only, on request - a calendar entry
      // for a stay that's already over isn't useful. Safe to click more
      // than once/routinely: every call here is either a no-op PATCH
      // (nothing actually changed) or fixes something real.
      const { data: dueStays, error: dueErr } = await supabase
        .from("stays")
        .select("id")
        .eq("approval_status", "approved")
        .gte("check_out", todayInBusinessTimezone());
      if (dueErr) throw dueErr;
      let backfilledCount = 0;
      for (const s of (dueStays ?? []) as { id: string }[]) {
        if (await syncStayCalendarEvent(s.id, { createIfMissing: true })) backfilledCount++;
      }
      return json({ ...(await fetchDogsAndTotals()), backfilledCount });
    } else if (action === "cancelStay") {
      // Admin cancelling an approved booking (Nov 30, 2026 - Suggested by
      // Estee: "How to cancel a booking from the admin side?"). The fee is
      // whatever admin entered - the panel prefills it from the
      // cancellation policy, but it's admin's call, so it isn't recomputed
      // here (unlike the portal's client cancel). The "stay cancelled"
      // text goes out client-side FIRST, same ordering as approve/deny/
      // bill. A fee > 0 then shows in Unbilled Stays (Send Fee Text /
      // Waive Fee); $0 goes straight to Past Stays.
      if (!stayId) return json({ error: "stayId is required" }, 400);
      const fee = typeof cancellationFee === "number" ? cancellationFee : NaN;
      if (!Number.isFinite(fee) || fee < 0) {
        return json({ error: "cancellationFee must be a number, 0 or more" }, 400);
      }
      // Conditional, so a stay that's already billed, cancelled by the
      // client a moment ago, or not approved can't be overwritten.
      const { data: cancelled, error: cancelErr } = await supabase.from("stays")
        .update({
          approval_status: "cancelled", cancelled_at: new Date().toISOString(),
          cancellation_fee: Math.round(fee * 100) / 100, cancelled_by: "admin",
        })
        .eq("id", stayId).in("approval_status", ["approved"]).is("billed_at", null)
        .select("id");
      if (cancelErr) throw cancelErr;
      if (!cancelled?.length) {
        return json({ error: "This stay can't be cancelled - it may already be billed or cancelled. Refresh and check." }, 409);
      }
      await removeStayFromCalendar(stayId);
    } else if (action === "billCancellationFee") {
      // A client cancelled from My Stays and owes a fee (Oct 29, 2026) -
      // the fee text itself is sent client-side FIRST (send-confirmation
      // type "cancellation_fee"), same "text actually went out" ordering
      // as billStay; this just stamps billed_at, moving it from Unbilled
      // Stays to Awaiting Payment. Mark Paid then works unchanged.
      if (!stayId) return json({ error: "stayId is required" }, 400);
      const { error: updateErr } = await supabase.from("stays")
        .update({ billed_at: new Date().toISOString() })
        .eq("id", stayId).eq("approval_status", "cancelled");
      if (updateErr) throw updateErr;
    } else if (action === "waiveCancellationFee") {
      // Admin forgives the fee (e.g. an emergency) - no text, Kim/Estee
      // tell the client personally. The amount stays on record; the stay
      // just moves to Past Stays as "Cancelled - fee waived".
      if (!stayId) return json({ error: "stayId is required" }, 400);
      const { error: updateErr } = await supabase.from("stays")
        .update({ cancellation_fee_waived_at: new Date().toISOString() })
        .eq("id", stayId).eq("approval_status", "cancelled");
      if (updateErr) throw updateErr;
    } else if (action === "billStatement") {
      // One statement text covering several of an owner's unbilled stays
      // (Dec 9, 2026). The text goes out client-side FIRST; this then
      // marks every stay in it billed, all stamped with one shared
      // statement_id so Awaiting Payment can show them as one statement
      // and Mark Paid can pay them together.
      if (idList.length === 0) return json({ error: "stayIds is required" }, 400);
      const { data: rows, error: rowsErr } = await supabase.from("stays")
        .select("id, owner_id, approval_status, billed_at, cancellation_fee, cancellation_fee_waived_at")
        .in("id", idList);
      if (rowsErr) throw rowsErr;
      const found = (rows ?? []) as {
        id: string; owner_id: string; approval_status: string; billed_at: string | null;
        cancellation_fee: number | null; cancellation_fee_waived_at: string | null;
      }[];
      const billable = (r: typeof found[number]) => !r.billed_at && (
        r.approval_status === "approved" ||
        (r.approval_status === "cancelled" && Number(r.cancellation_fee) > 0 && !r.cancellation_fee_waived_at)
      );
      if (found.length !== new Set(idList).size || new Set(found.map((r) => r.owner_id)).size !== 1 || !found.every(billable)) {
        return json({ error: "These stays can't go on one statement - they may belong to different owners or already be billed. Refresh and check." }, 409);
      }
      const { error: updateErr } = await supabase.from("stays")
        .update({ billed_at: new Date().toISOString(), statement_id: crypto.randomUUID() })
        .in("id", idList).is("billed_at", null);
      if (updateErr) throw updateErr;
    } else if (action === "setOwnerDaycare") {
      // The owner page's Daycare enabled switch and per-client rate
      // override (Dec 9, 2026). A null/blank rate means "use the default
      // daycare rate from Pricing".
      const { ownerId, daycareEnabled, daycareRate } = body as { ownerId?: unknown; daycareEnabled?: unknown; daycareRate?: unknown };
      if (typeof ownerId !== "string" || !ownerId) return json({ error: "ownerId is required" }, 400);
      const patch: Record<string, unknown> = {};
      if (daycareEnabled !== undefined) {
        if (typeof daycareEnabled !== "boolean") return json({ error: "daycareEnabled must be true or false" }, 400);
        patch.daycare_enabled = daycareEnabled;
      }
      if (daycareRate !== undefined) {
        if (daycareRate !== null && (typeof daycareRate !== "number" || !Number.isFinite(daycareRate) || daycareRate <= 0)) {
          return json({ error: "The daycare rate must be a positive number, or blank for the default." }, 400);
        }
        patch.daycare_rate = daycareRate;
      }
      if (Object.keys(patch).length === 0) return json({ error: "Nothing to update" }, 400);
      const { error: updateErr } = await supabase.from("owners").update(patch).eq("id", ownerId);
      if (updateErr) throw updateErr;
    } else if (action === "setOwnerNotes") {
      // Private notes on an owner (Dec 23, 2026) - admin only, carried
      // across every stay. Blank clears them.
      const { ownerId, notes } = body as { ownerId?: unknown; notes?: unknown };
      if (typeof ownerId !== "string" || !ownerId) return json({ error: "ownerId is required" }, 400);
      if (notes != null && typeof notes !== "string") return json({ error: "notes must be text" }, 400);
      const { error: updateErr } = await supabase.from("owners")
        .update({ admin_notes: String(notes ?? "").trim() || null }).eq("id", ownerId);
      if (updateErr) throw updateErr;
    } else if (action === "setDogNotes") {
      // A dog's private notes and Do not rebook flag (Dec 23, 2026).
      const { dogId, notes, doNotRebook } = body as { dogId?: unknown; notes?: unknown; doNotRebook?: unknown };
      if (typeof dogId !== "string" || !dogId) return json({ error: "dogId is required" }, 400);
      const patch: Record<string, unknown> = {};
      if (notes !== undefined) {
        if (notes !== null && typeof notes !== "string") return json({ error: "notes must be text" }, 400);
        patch.admin_notes = String(notes ?? "").trim() || null;
      }
      if (doNotRebook !== undefined) {
        if (typeof doNotRebook !== "boolean") return json({ error: "doNotRebook must be true or false" }, 400);
        patch.do_not_rebook = doNotRebook;
      }
      if (Object.keys(patch).length === 0) return json({ error: "Nothing to update" }, 400);
      const { error: updateErr } = await supabase.from("dogs").update(patch).eq("id", dogId);
      if (updateErr) throw updateErr;
    } else if (action === "setExtraCharges") {
      // A booking request's extra charge lines (Dec 23, 2026), typed in by
      // admin after reading the feeding answer. Saved at the amounts
      // entered; estimated_cost swaps the old lines' total for the new
      // one, so it always includes them and they carry into billing.
      if (!stayId) return json({ error: "stayId is required" }, 400);
      const lines = cleanExtraCharges((body as { extraCharges?: unknown }).extraCharges);
      if (!lines) {
        return json({ error: "Each charge needs a description, an amount per day (0 or more) and a whole number of days." }, 400);
      }
      const { data: current, error: currentErr } = await supabase
        .from("stays").select("approval_status, estimated_cost, extra_charges").eq("id", stayId).single();
      if (currentErr) throw currentErr;
      const cur = current as { approval_status: string; estimated_cost: number | null; extra_charges: unknown };
      if (cur.approval_status !== "pending") {
        return json({ error: "Extra charges can only be added to a request that's still pending." }, 409);
      }
      const base = Number(cur.estimated_cost ?? 0) - extraChargesTotal(cleanExtraCharges(cur.extra_charges) ?? []);
      const { error: updateErr } = await supabase.from("stays").update({
        extra_charges: lines,
        estimated_cost: Math.round((base + extraChargesTotal(lines)) * 100) / 100,
      }).eq("id", stayId);
      if (updateErr) throw updateErr;
    } else if (action === "bookDaycare") {
      const result = await bookDaycare(body as Record<string, unknown>);
      if (result) return result;
    } else if (action === "bookStay") {
      const result = await bookStay(body as Record<string, unknown>);
      if ("error" in result) return result.error;
    } else if (action === "markPaid") {
      // Just a status flip (Sept 21, 2026; a thank-you/review-request text
      // was added Sept 30, 2026, but it's sent client-side FIRST, same
      // "text actually went out" ordering as billStay/approveStay/
      // denyStay - this function still only ever touches paid_at).
      // stayIds (Dec 9, 2026) pays every stay on a statement at once.
      if (!stayId && idList.length === 0) return json({ error: "stayId is required" }, 400);
      const paid = supabase.from("stays").update({ paid_at: new Date().toISOString() });
      const { error: updateErr } = await (stayId ? paid.eq("id", stayId) : paid.in("id", idList));
      if (updateErr) throw updateErr;
    } else if (action) {
      return json({ error: `Unknown action: ${action}` }, 400);
    }

    return json(await fetchDogsAndTotals());
  } catch (err) {
    console.error("admin-data error:", err);
    return json({ error: (err as Error).message }, 500);
  }
}

// Only actually start listening when run directly (as Supabase does in
// deployment) - not when imported by a test file.
if (import.meta.main) {
  serve(handleRequest);
}
