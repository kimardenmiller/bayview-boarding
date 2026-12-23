import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Serves the business's configurable settings (day rate, multi-dog
// discount %, holiday upcharge %, vet clinic list) - see the migration
// for why these live in the database instead of hardcoded constants.
//
// Reads are public and unauthenticated (every visitor's browser needs
// this to build the booking form and estimate cost), same pattern as
// lookup-client. Writes require the admin password, checked here,
// server-side - same secret as admin-data.
const ADMIN_PASSWORD = Deno.env.get("ADMIN_PASSWORD")!;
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

// `path` is the file's location within the "about-photos" Storage
// bucket (public, see the migration) - the client resolves it to an
// actual URL itself via supabase.storage.from('about-photos')
// .getPublicUrl(path), same as it already knows the Supabase project
// URL/key (both public/anon, already in the client bundle).
interface AboutPhoto {
  path: string;
  alt: string;
}

// Client portal cancellation policy (Oct 29, 2026) - exactly 3 tiers by
// hours left before drop-off: more than lateHours -> earlyFeePercent,
// within lateHours -> lateFeePercent, within lastMinuteHours ->
// lastMinuteFeePercent. Stored as-is (jsonb), same as about_photos.
interface CancellationPolicy {
  lateHours: number;
  lastMinuteHours: number;
  earlyFeePercent: number;
  lateFeePercent: number;
  lastMinuteFeePercent: number;
}

interface SettingsRow {
  day_rate: number;
  minimum_stay: number;
  multi_dog_discount: number;
  holiday_upcharge: number;
  vets: string[];
  packing_list: string[];
  sms_confirmation: string;
  sms_reminder: string;
  sms_billing: string;
  sms_pickup_reminder: string;
  sms_pickup_soon: string;
  sms_footer: string;
  sms_request_received: string;
  sms_denied: string;
  sms_paid: string;
  sms_cancelled: string;
  sms_cancellation_fee: string;
  cancellation_policy: CancellationPolicy;
  about_photos: AboutPhoto[];
  primary_manager_phone?: string;
  secondary_manager_phone?: string;
  default_broadcast_message?: string;
  sms_statement?: string;
  sms_extra_charges?: string;
  daycare_rate?: number;
  sms_daycare_billing?: string;
}

// Public columns only - every visitor's browser fetches these to build
// the booking form/estimate and to complete their own submission's SMS
// sends. sms_footer is included here (it's just template text with
// {primaryManagerPhone}/{secondaryManagerPhone} placeholders in it, same
// as the other 4 templates) - the ADMIN_ONLY columns below are the part
// that must never reach a public read, since those are the actual phone
// numbers those placeholders get filled with.
const PUBLIC_COLUMNS =
  "day_rate, minimum_stay, multi_dog_discount, holiday_upcharge, vets, packing_list, sms_confirmation, sms_reminder, sms_billing, sms_pickup_reminder, sms_pickup_soon, sms_footer, sms_request_received, sms_denied, sms_paid, sms_cancelled, sms_cancellation_fee, cancellation_policy, about_photos";
// sms_statement, daycare_rate and sms_daycare_billing (Dec 9, 2026) are
// admin-only too: only the admin panel sends statements or books and
// bills daycare, and daycare must never show anywhere public.
// sms_extra_charges (Dec 23, 2026) too - only the admin panel sends it.
const ADMIN_ONLY_COLUMNS = "primary_manager_phone, secondary_manager_phone, default_broadcast_message, sms_statement, daycare_rate, sms_daycare_billing, sms_extra_charges";
const ADMIN_COLUMNS = `${PUBLIC_COLUMNS}, ${ADMIN_ONLY_COLUMNS}`;

function toClientShape(row: SettingsRow) {
  const shape: Record<string, unknown> = {
    dayRate: row.day_rate,
    minimumStay: row.minimum_stay,
    multiDogDiscount: row.multi_dog_discount,
    holidayUpcharge: row.holiday_upcharge,
    vets: row.vets,
    packingList: row.packing_list,
    smsConfirmation: row.sms_confirmation,
    smsReminder: row.sms_reminder,
    smsBilling: row.sms_billing,
    smsPickupReminder: row.sms_pickup_reminder,
    smsPickupSoon: row.sms_pickup_soon,
    smsFooter: row.sms_footer,
    smsRequestReceived: row.sms_request_received,
    smsDenied: row.sms_denied,
    smsPaid: row.sms_paid,
    smsCancelled: row.sms_cancelled,
    smsCancellationFee: row.sms_cancellation_fee,
    cancellationPolicy: row.cancellation_policy,
    aboutPhotos: row.about_photos,
  };
  // Only present at all when the row was fetched with ADMIN_COLUMNS -
  // a public caller's response simply never has these keys, rather than
  // having them present-but-blank (which could look like "no phone set"
  // instead of "you're not allowed to see this").
  if (row.primary_manager_phone !== undefined) shape.primaryManagerPhone = row.primary_manager_phone;
  if (row.secondary_manager_phone !== undefined) shape.secondaryManagerPhone = row.secondary_manager_phone;
  if (row.default_broadcast_message !== undefined) shape.defaultBroadcastMessage = row.default_broadcast_message;
  if (row.sms_statement !== undefined) shape.smsStatement = row.sms_statement;
  if (row.sms_extra_charges !== undefined) shape.smsExtraCharges = row.sms_extra_charges;
  if (row.daycare_rate !== undefined) shape.daycareRate = row.daycare_rate === null ? null : Number(row.daycare_rate);
  if (row.sms_daycare_billing !== undefined) shape.smsDaycareBilling = row.sms_daycare_billing;
  return shape;
}

interface UpdatesInput {
  dayRate?: number;
  minimumStay?: number;
  multiDogDiscount?: number;
  holidayUpcharge?: number;
  vets?: string[];
  packingList?: string[];
  smsConfirmation?: string;
  smsReminder?: string;
  smsBilling?: string;
  smsPickupReminder?: string;
  smsPickupSoon?: string;
  smsFooter?: string;
  smsRequestReceived?: string;
  smsDenied?: string;
  smsPaid?: string;
  smsCancelled?: string;
  smsCancellationFee?: string;
  cancellationPolicy?: CancellationPolicy;
  aboutPhotos?: AboutPhoto[];
  primaryManagerPhone?: string;
  secondaryManagerPhone?: string;
  defaultBroadcastMessage?: string;
  smsStatement?: string;
  smsExtraCharges?: string;
  daycareRate?: number;
  smsDaycareBilling?: string;
}

// Shared by vets/packingList - both are "non-empty list of non-blank,
// non-duplicate strings", just with different field names in error text.
function validateStringList(list: unknown, fieldName: string): string[] {
  const errors: string[] = [];
  if (!Array.isArray(list) || list.length === 0) {
    errors.push(`${fieldName} must be a non-empty list`);
    return errors;
  }
  if (list.some((v) => typeof v !== "string" || !v.trim())) {
    errors.push(`${fieldName} must not contain blank entries`);
    return errors;
  }
  const seen = new Set<string>();
  for (const v of list as string[]) {
    const key = v.trim().toLowerCase();
    if (seen.has(key)) {
      errors.push(`${fieldName} contains a duplicate: "${v.trim()}"`);
      break;
    }
    seen.add(key);
  }
  return errors;
}

// Only the fields actually present in `updates` are validated/applied -
// an admin editing just the vet list shouldn't have to resend the rate.
function validateCancellationPolicy(policy: unknown): string[] {
  const p = policy as Partial<CancellationPolicy> | null;
  const isNum = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  if (!p || typeof p !== "object") return ["cancellationPolicy must be an object"];
  const errors: string[] = [];
  if (!isNum(p.lateHours) || !isNum(p.lastMinuteHours) || p.lastMinuteHours! <= 0 || p.lateHours! <= p.lastMinuteHours!) {
    errors.push("cancellationPolicy hours must be positive, with the first cutoff further out than the second (e.g. 72 and 24)");
  }
  for (const key of ["earlyFeePercent", "lateFeePercent", "lastMinuteFeePercent"] as const) {
    if (!isNum(p[key]) || p[key]! < 0 || p[key]! > 100) {
      errors.push(`cancellationPolicy.${key} must be a percent from 0 to 100`);
    }
  }
  return errors;
}

function validateUpdates(updates: UpdatesInput): string[] {
  const errors: string[] = [];

  if (updates.dayRate !== undefined) {
    if (typeof updates.dayRate !== "number" || !Number.isFinite(updates.dayRate) || updates.dayRate <= 0) {
      errors.push("dayRate must be a positive number");
    }
  }
  if (updates.minimumStay !== undefined) {
    if (typeof updates.minimumStay !== "number" || !Number.isFinite(updates.minimumStay) || updates.minimumStay <= 0) {
      errors.push("minimumStay must be a positive number");
    }
  }
  if (updates.multiDogDiscount !== undefined) {
    if (
      typeof updates.multiDogDiscount !== "number" || !Number.isFinite(updates.multiDogDiscount) ||
      updates.multiDogDiscount < 0 || updates.multiDogDiscount >= 1
    ) {
      errors.push("multiDogDiscount must be a number between 0 and 1 (e.g. 0.10 for 10%)");
    }
  }
  if (updates.holidayUpcharge !== undefined) {
    if (
      typeof updates.holidayUpcharge !== "number" || !Number.isFinite(updates.holidayUpcharge) ||
      updates.holidayUpcharge < 0
    ) {
      errors.push("holidayUpcharge must be a non-negative number (e.g. 0.30 for 30%)");
    }
  }
  if (updates.vets !== undefined) {
    errors.push(...validateStringList(updates.vets, "vets"));
  }
  if (updates.packingList !== undefined) {
    errors.push(...validateStringList(updates.packingList, "packingList"));
  }
  if (updates.smsConfirmation !== undefined && !updates.smsConfirmation?.trim()) {
    errors.push("smsConfirmation must not be blank");
  }
  if (updates.smsReminder !== undefined && !updates.smsReminder?.trim()) {
    errors.push("smsReminder must not be blank");
  }
  if (updates.smsBilling !== undefined && !updates.smsBilling?.trim()) {
    errors.push("smsBilling must not be blank");
  }
  if (updates.smsPickupReminder !== undefined && !updates.smsPickupReminder?.trim()) {
    errors.push("smsPickupReminder must not be blank");
  }
  if (updates.smsPickupSoon !== undefined && !updates.smsPickupSoon?.trim()) {
    errors.push("smsPickupSoon must not be blank");
  }
  if (updates.smsFooter !== undefined && !updates.smsFooter?.trim()) {
    errors.push("smsFooter must not be blank");
  }
  if (updates.smsRequestReceived !== undefined && !updates.smsRequestReceived?.trim()) {
    errors.push("smsRequestReceived must not be blank");
  }
  if (updates.smsDenied !== undefined && !updates.smsDenied?.trim()) {
    errors.push("smsDenied must not be blank");
  }
  if (updates.smsPaid !== undefined && !updates.smsPaid?.trim()) {
    errors.push("smsPaid must not be blank");
  }
  if (updates.smsCancelled !== undefined && !updates.smsCancelled?.trim()) {
    errors.push("smsCancelled must not be blank");
  }
  if (updates.smsCancellationFee !== undefined && !updates.smsCancellationFee?.trim()) {
    errors.push("smsCancellationFee must not be blank");
  }
  if (updates.smsStatement !== undefined && !updates.smsStatement?.trim()) {
    errors.push("smsStatement must not be blank");
  }
  if (updates.smsExtraCharges !== undefined && !updates.smsExtraCharges?.trim()) {
    errors.push("smsExtraCharges must not be blank");
  }
  if (updates.daycareRate !== undefined) {
    if (typeof updates.daycareRate !== "number" || !Number.isFinite(updates.daycareRate) || updates.daycareRate <= 0) {
      errors.push("daycareRate must be a positive number");
    }
  }
  if (updates.smsDaycareBilling !== undefined && !updates.smsDaycareBilling?.trim()) {
    errors.push("smsDaycareBilling must not be blank");
  }
  if (updates.cancellationPolicy !== undefined) {
    errors.push(...validateCancellationPolicy(updates.cancellationPolicy));
  }
  if (updates.defaultBroadcastMessage !== undefined && !updates.defaultBroadcastMessage?.trim()) {
    errors.push("defaultBroadcastMessage must not be blank");
  }
  if (updates.aboutPhotos !== undefined) {
    if (!Array.isArray(updates.aboutPhotos)) {
      errors.push("aboutPhotos must be a list");
    } else if (updates.aboutPhotos.some((p) => typeof p?.path !== "string" || !p.path.trim())) {
      errors.push("aboutPhotos entries must each have a non-blank path");
    }
  }
  // Deliberately no non-blank check on the manager phone numbers - both
  // start blank right after the migration that added them, until admin
  // fills them in for the first time, and clearing one temporarily
  // (e.g. mid-edit) shouldn't be treated as an error the way a blank SMS
  // template would be.

  return errors;
}

export async function handleRequest(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { password, updates } = body as { password?: string; updates?: UpdatesInput };

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    if (updates) {
      // A write. Password required, regardless of what's being changed.
      if (password !== ADMIN_PASSWORD) {
        return json({ error: "Incorrect password" }, 401);
      }
      const errors = validateUpdates(updates);
      if (errors.length > 0) {
        return json({ error: `Invalid settings: ${errors.join(", ")}` }, 400);
      }

      const patch: Record<string, unknown> = {};
      if (updates.dayRate !== undefined) patch.day_rate = updates.dayRate;
      if (updates.minimumStay !== undefined) patch.minimum_stay = updates.minimumStay;
      if (updates.multiDogDiscount !== undefined) patch.multi_dog_discount = updates.multiDogDiscount;
      if (updates.holidayUpcharge !== undefined) patch.holiday_upcharge = updates.holidayUpcharge;
      if (updates.vets !== undefined) patch.vets = updates.vets.map((v) => v.trim());
      if (updates.packingList !== undefined) patch.packing_list = updates.packingList.map((v) => v.trim());
      if (updates.smsConfirmation !== undefined) patch.sms_confirmation = updates.smsConfirmation.trim();
      if (updates.smsReminder !== undefined) patch.sms_reminder = updates.smsReminder.trim();
      if (updates.smsBilling !== undefined) patch.sms_billing = updates.smsBilling.trim();
      if (updates.smsPickupReminder !== undefined) patch.sms_pickup_reminder = updates.smsPickupReminder.trim();
      if (updates.smsPickupSoon !== undefined) patch.sms_pickup_soon = updates.smsPickupSoon.trim();
      if (updates.smsFooter !== undefined) patch.sms_footer = updates.smsFooter.trim();
      if (updates.smsRequestReceived !== undefined) patch.sms_request_received = updates.smsRequestReceived.trim();
      if (updates.smsDenied !== undefined) patch.sms_denied = updates.smsDenied.trim();
      if (updates.smsPaid !== undefined) patch.sms_paid = updates.smsPaid.trim();
      if (updates.smsCancelled !== undefined) patch.sms_cancelled = updates.smsCancelled.trim();
      if (updates.smsCancellationFee !== undefined) patch.sms_cancellation_fee = updates.smsCancellationFee.trim();
      if (updates.smsStatement !== undefined) patch.sms_statement = updates.smsStatement.trim();
      if (updates.smsExtraCharges !== undefined) patch.sms_extra_charges = updates.smsExtraCharges.trim();
      if (updates.daycareRate !== undefined) patch.daycare_rate = updates.daycareRate;
      if (updates.smsDaycareBilling !== undefined) patch.sms_daycare_billing = updates.smsDaycareBilling.trim();
      if (updates.cancellationPolicy !== undefined) {
        const { lateHours, lastMinuteHours, earlyFeePercent, lateFeePercent, lastMinuteFeePercent } = updates.cancellationPolicy;
        patch.cancellation_policy = { lateHours, lastMinuteHours, earlyFeePercent, lateFeePercent, lastMinuteFeePercent };
      }
      if (updates.primaryManagerPhone !== undefined) patch.primary_manager_phone = updates.primaryManagerPhone.trim();
      if (updates.secondaryManagerPhone !== undefined) patch.secondary_manager_phone = updates.secondaryManagerPhone.trim();
      if (updates.defaultBroadcastMessage !== undefined) patch.default_broadcast_message = updates.defaultBroadcastMessage.trim();
      if (updates.aboutPhotos !== undefined) {
        patch.about_photos = updates.aboutPhotos.map((p) => ({ path: p.path.trim(), alt: (p.alt || "").trim() }));
      }
      patch.updated_at = new Date().toISOString();

      // A write always comes from an authenticated admin - hand back the
      // full admin shape (phone numbers included) so the UI that just
      // saved a change can also re-sync from the same response, same as
      // every other field here.
      const { data, error } = await supabase
        .from("settings")
        .update(patch)
        .eq("id", true)
        .select(ADMIN_COLUMNS);
      if (error) throw error;

      return json(toClientShape(data[0] as SettingsRow));
    }

    if (password) {
      // Admin-authenticated read (Sept 18, 2026) - lets the admin UI
      // populate the manager-phone fields for editing without ever
      // putting those numbers in the public response. Distinct from the
      // write path above: no `updates` here, just a password.
      if (password !== ADMIN_PASSWORD) {
        return json({ error: "Incorrect password" }, 401);
      }
      const { data, error } = await supabase
        .from("settings")
        .select(ADMIN_COLUMNS)
        .eq("id", true)
        .limit(1);
      if (error) throw error;
      if (!data || data.length === 0) {
        return json({ error: "Settings not found" }, 500);
      }
      return json(toClientShape(data[0] as SettingsRow));
    }

    // A plain read - public, no password needed. Never selects
    // primary_manager_phone/secondary_manager_phone - see PUBLIC_COLUMNS.
    const { data, error } = await supabase
      .from("settings")
      .select(PUBLIC_COLUMNS)
      .eq("id", true)
      .limit(1);
    if (error) throw error;
    if (!data || data.length === 0) {
      return json({ error: "Settings not found" }, 500);
    }

    return json(toClientShape(data[0] as SettingsRow));
  } catch (err) {
    console.error("settings error:", err);
    return json({ error: (err as Error).message }, 500);
  }
}

// Only actually start listening when run directly (as Supabase does in
// deployment) - not when imported by a test file.
if (import.meta.main) {
  serve(handleRequest);
}
