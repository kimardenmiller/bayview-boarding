import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { buildOwnerCopyNotice } from "../_shared/contact.ts";

// Sept 21, 2026: outbound REST calls prefer a restricted API key
// (SID + Secret) over the raw Auth Token, on Twilio's own recommendation
// - an API key can be scoped and independently revoked/rotated without
// touching the Auth Token itself (which grants full, unscoped account
// access). Falls back to TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN if no API
// key is set - staging deliberately still uses that pair (Twilio's real
// "Test Credentials" have no API-key equivalent, and they're the only
// mechanism that guarantees a send can never actually go out, regardless
// of destination number - see FIXES.txt). TWILIO_ACCOUNT_SID is always
// required either way - Twilio's API takes the real Account SID in the
// URL path regardless of which credential authenticates the request.
const TWILIO_ACCOUNT_SID = Deno.env.get("TWILIO_ACCOUNT_SID")!;
const TWILIO_API_KEY_SID = Deno.env.get("TWILIO_API_KEY_SID");
const TWILIO_API_KEY_SECRET = Deno.env.get("TWILIO_API_KEY_SECRET");
const TWILIO_AUTH_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN");
const TWILIO_AUTH_USER = TWILIO_API_KEY_SID || TWILIO_ACCOUNT_SID;
const TWILIO_AUTH_SECRET = TWILIO_API_KEY_SECRET || TWILIO_AUTH_TOKEN;
const TWILIO_FROM = Deno.env.get("TWILIO_PHONE")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// Fallback only - used if a caller doesn't pass packing_list (e.g. an old
// client bundle before this was wired through, or a direct/manual call).
// The real, admin-editable value lives in the `settings` table now (Sept
// 16, 2026) - callers (App.js, send-reminders) fetch it themselves and
// pass it through, since this function has no DB access of its own.
const DEFAULT_PACKING_LIST = [
  "Food",
  "Leash & doggy bags",
  "Bed & favorite blanket",
  "Favorite treats",
  "Favorite toys",
  "Favorite food bowl (we provide a water bowl)",
  "Written special instructions including vet name, address, and phone",
].join(", ");

// The payment line from the Billing template (Zelle/Venmo only - no card
// payments), shared by the statement and daycare billing fallbacks.
const PAYMENT_LINE = "You can make payment on Venmo @Kim-Miller or Zelle @(650) 302-0731. Please leave us a review: https://g.page/r/CX9YK-LEWX_nEAI/review";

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

// Replaces {placeholders} in a template with the matching value from vars -
// left as-is (unfilled) if a key isn't provided, rather than silently
// producing "undefined" in an actual outbound text.
export function fillTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key) => (key in vars ? vars[key] : match));
}

// Whole dollars only, comma-separated - "1795.5" -> "1,796" (rounds up
// at exactly .50, same as a plain Math.round for a positive amount).
// Sept 18, 2026: a bare `${amount}` was originally going out in real
// texts as "$1795.5"; cents were then added ("$1,795.50") before this
// same-day follow-up dropped them again in favor of whole dollars
// everywhere. Non-numeric input (including "") passes through unchanged
// rather than becoming "NaN" in a real message.
export function formatDollars(amount: unknown): string {
  if (amount === null || amount === undefined || amount === "") return "";
  const n = Number(amount);
  if (Number.isNaN(n)) return String(amount);
  return Math.round(n).toLocaleString("en-US");
}

// A stay's extra charge lines (Dec 23, 2026): [{description, perDay,
// days}] -> "Refrigerated food: $10/day × 4 days = $40", one per line. Per-
// day amounts keep their cents ($2.50) - only whole-dollar ones drop them.
export function formatExtraCharges(lines: unknown): string {
  if (!Array.isArray(lines)) return "";
  const money = (n: number) =>
    Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return lines
    // deno-lint-ignore no-explicit-any
    .filter((l: any) => l && String(l.description ?? "").trim())
    // deno-lint-ignore no-explicit-any
    .map((l: any) => {
      const perDay = Number(l.perDay) || 0;
      const days = Number(l.days) || 0;
      return `${String(l.description).trim()}: $${money(perDay)}/day × ${days} day${days !== 1 ? "s" : ""} = $${money(Math.round(perDay * days * 100) / 100)}`;
    })
    .join("\n");
}

// "09:00" / "09:00:00" -> "9:00 AM", "17:00" -> "5:00 PM" (Oct 14, 2026,
// on request - every drop-off/pickup time in a text was raw 24-hour,
// read oddly for a text message). No leading zero on the hour, matching
// how someone would actually type it in a message. Non-empty input only
// - every caller already guards with `time ? ... : ""` before this is
// reached, same pattern as formatDollars above.
export function formatTime12h(time24: string): string {
  const [hStr, mStr] = time24.split(":");
  const h24 = parseInt(hStr, 10);
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 || 12;
  return `${h12}:${mStr} ${period}`;
}

// "Don" -> "is", "Don & Bob" -> "are" - the billing text names every dog on
// a shared stay joined with " & " (see App.js's sendBill), so the verb has
// to agree with however many names actually made it in.
export function dogVerb(dogName: string | undefined): string {
  return dogName && dogName.includes(" & ") ? "are" : "is";
}

// Shared by the client send and the Kim/Estee copy sends below - a plain
// number of digits in, Twilio's E.164 format out.
function toE164(rawNumber: string): string {
  const digits = rawNumber.replace(/\D/g, "");
  return digits.startsWith("1") ? `+${digits}` : `+1${digits}`;
}

async function sendTwilioSms(to: string, body: string): Promise<{ ok: boolean; result: unknown }> {
  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`,
    {
      method: "POST",
      headers: {
        "Authorization": "Basic " + btoa(`${TWILIO_AUTH_USER}:${TWILIO_AUTH_SECRET}`),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ From: TWILIO_FROM, To: to, Body: body }),
    }
  );
  return { ok: response.ok, result: await response.json() };
}

// Fires the Kim/Estee copy of a just-sent client text - best-effort, on
// request (Sept 18, 2026): they should see exactly what every client text
// said without being on the thread themselves. Never allowed to affect the
// client send's own success/failure - a failed copy is only logged.
// `adminNote` (Dec 26, 2026) is extra text for Kim/Estee's copy only -
// the intake scores on a request-received text - never the client's.
async function notifyOwnersOfClientText(ownerName: string, ownerPhone: string, message: string, phones: string[], adminNote = ""): Promise<void> {
  const notice = buildOwnerCopyNotice(ownerName || "a client", ownerPhone || "", message) + (adminNote ? `\n\n${adminNote}` : "");
  for (const phone of phones) {
    if (!phone) continue; // not yet set in Admin - nothing to send to
    try {
      const { ok, result } = await sendTwilioSms(toE164(phone), notice);
      if (!ok) console.error("Owner copy notice failed:", JSON.stringify(result));
    } catch (err) {
      console.error("Owner copy notice failed:", (err as Error).message);
    }
  }
}

// The footer (sms_footer) and the actual phone numbers it fills
// {primaryManagerPhone}/{secondaryManagerPhone} with both live in
// `settings` now (Sept 18, 2026) - this function has its own DB access
// for exactly this, service-role, same as every other Edge Function that
// needs data a public/anon read can't be trusted with (the phone numbers
// specifically; the footer template text itself is also public-readable,
// same as the other 4 templates, but fetching it alongside the numbers
// here means every caller gets the current footer automatically rather
// than needing to fetch and pass it through themselves).
async function fetchFooterAndPhones(): Promise<{ footer: string; primaryPhone: string; secondaryPhone: string }> {
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const { data, error } = await supabase
    .from("settings")
    .select("sms_footer, primary_manager_phone, secondary_manager_phone")
    .eq("id", true)
    .limit(1);
  if (error) throw error;
  const row = data?.[0] as { sms_footer: string; primary_manager_phone: string; secondary_manager_phone: string } | undefined;
  return {
    footer: row?.sms_footer || "",
    primaryPhone: row?.primary_manager_phone || "",
    secondaryPhone: row?.secondary_manager_phone || "",
  };
}

// "Buddy: intake score 72 / 100", one line per scored dog on the stay
// (Dec 26, 2026) - read from the database by stay id, since the score is
// never sent to the owner's browser to pass along. Best-effort: a failed
// read just leaves the lines off. Admin-only - only ever added to the
// Kim/Estee copy below, never to the client's own text.
export async function intakeScoreNote(stayId: unknown): Promise<string> {
  if (typeof stayId !== "string" || !/^[0-9a-f-]{36}$/i.test(stayId)) return "";
  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data, error } = await supabase.from("stay_dogs").select("name, intake_score").eq("stay_id", stayId);
    if (error) throw error;
    return ((data ?? []) as { name: string; intake_score: number | null }[])
      .filter((d) => d.intake_score != null)
      .map((d) => `${d.name}: intake score ${d.intake_score} / 100`)
      .join("\n");
  } catch (err) {
    console.error("Intake score read failed:", (err as Error).message);
    return "";
  }
}

// Exported (rather than only passed inline to serve()) so it can be unit
// tested directly with a constructed Request - no live server needed.
export async function handleRequest(req: Request): Promise<Response> {
  try {
    if (req.method === "OPTIONS") {
      return new Response("ok", { headers: corsHeaders });
    }

    const text = await req.text();
    if (!text) return json({ error: "Empty body" }, 400);

    const {
      type, owner_name, owner_phone, dog_name, check_in, check_out,
      drop_time, pickup_time, estimated_cost, final_cost,
      message_template, packing_list, billing_breakdown, denial_reason, cancellation_fee,
      extra_charges, stay_id,
    } = JSON.parse(text);
    const extraChargesText = formatExtraCharges(extra_charges);

    const firstName = owner_name?.split(" ")[0] || "there";
    const dropDate = check_in ? new Date(check_in + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : "";
    const pickDate = check_out ? new Date(check_out + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : "";
    const dropTimeStr = drop_time ? formatTime12h(drop_time) : "";
    const pickTimeStr = pickup_time ? formatTime12h(pickup_time) : "";
    // One bullet per line (Sept 19, 2026, on request - was a single
    // comma-separated run-on sentence) - a leading "• " on the first item
    // too, so it reads as a list from the very first line, not just the
    // ones after a line break.
    const packingListStr = "• " + (Array.isArray(packing_list) ? packing_list : (packing_list ? packing_list.split(", ") : DEFAULT_PACKING_LIST.split(", "))).join("\n• ");

    const { footer, primaryPhone, secondaryPhone } = await fetchFooterAndPhones();
    const templateVars = {
      firstName, dogName: dog_name || "", dogVerb: dogVerb(dog_name), dropDate, dropTime: dropTimeStr,
      pickDate, pickTime: pickTimeStr, pickupDate: pickDate, pickupTime: pickTimeStr,
      estimatedCost: formatDollars(estimated_cost),
      finalCost: formatDollars(final_cost),
      billingBreakdown: billing_breakdown || "",
      packingList: packingListStr,
      primaryManagerPhone: primaryPhone, secondaryManagerPhone: secondaryPhone,
      // A leading space + trailing period baked in here (not in the
      // template) so the sentence reads correctly whether or not a
      // reason was given - {denialReason} just disappears cleanly when
      // blank instead of leaving an awkward gap (Sept 21, 2026).
      denialReason: denial_reason ? ` Reason: ${denial_reason}.` : "",
      // Same idea for a client cancelling from My Stays (Oct 29, 2026):
      // disappears cleanly for a free cancellation.
      // A request's extra charges (Dec 23, 2026): {extraCharges} is the
      // lines alone; {extraChargesNote} is the Booking Confirmation's own
      // sentence, "" when there are none.
      extraCharges: extraChargesText,
      extraChargesNote: extraChargesText ? `\nIncludes extra charges:\n${extraChargesText}\n` : "",
      cancellationFeeNote: Number(cancellation_fee) > 0
        ? ` Per our cancellation policy, a cancellation fee of $${formatDollars(cancellation_fee)} applies - we'll text you the details.`
        : "",
    };

    let message = "";

    if (message_template) {
      message = fillTemplate(message_template, templateVars);
    } else if (type === "reminder") {
      message = `Hi ${firstName}! Just a reminder that ${dog_name}'s stay at Bayview Boarding starts tomorrow at ${dropTimeStr}. Here's what to bring:\n${packingListStr}\nSee you then! — Kim & Estee`;
    } else if (type === "billing") {
      // "Thank you for visiting" (Sept 19, 2026, on request) - dropped
      // the "ready for pickup" framing entirely, since this text goes out
      // whenever admin bills a stay, not only right at pickup time (e.g.
      // a corrected resend days later would have read oddly). The full
      // line-item math (billing_breakdown, built client-side from the
      // same admin-reviewed dates/rate - see App.js's sendBill) comes
      // before the total, not just the total alone.
      const breakdownBlock = billing_breakdown ? `\n${billing_breakdown}\n` : "";
      // "Please leave us a review" (Sept 26, 2026, on request, once the
      // Google Business Profile existed) - Google's own review-form
      // short link, same one already on the About page.
      message = `Hi ${firstName}! Thank you for visiting Bayview Boarding with ${dog_name}. Here's your billing detail:${breakdownBlock}\nTotal: $${formatDollars(final_cost)}\n\nThanks for choosing Bayview Boarding!\n\n${PAYMENT_LINE}\n\n— Kim & Estee`;
    } else if (type === "pickup") {
      message = `It's been wonderful having ${dog_name}! We have you down for pick up at ${pickDate} ${pickTimeStr}. Please let us know in our shared group text thread if anything has changed. Otherwise, we'll see you tomorrow at ${pickTimeStr}. — Kim & Estee`;
    } else if (type === "pickup_soon") {
      // 2 hours before pickup (Nov 30, 2026, on request) - the "shared
      // group thread mentioned below" is the footer's group-text line.
      message = `Hi ${firstName}! ${dog_name}'s pickup time (${pickTimeStr}) is almost here. When you're en route, please text us on the shared group thread mentioned below with your ETA! 😊 — Kim & Estee`;
    } else if (type === "request_received") {
      // Sept 21, 2026: a submission is a request now, not an instant
      // booking - this goes out immediately at submission; the real
      // confirmation (below) now waits until admin approves it instead.
      message = `Hi ${firstName}! We've received your booking request for ${dog_name} - ${dropDate} to ${pickDate}. We'll review it and confirm within 24 hours. Estimated cost: $${formatDollars(estimated_cost)}.${templateVars.extraChargesNote} — Kim & Estee`;
    } else if (type === "denied") {
      const reasonSuffix = denial_reason ? ` Reason: ${denial_reason}.` : "";
      message = `Hi ${firstName}! Unfortunately we're unable to accept your booking request for ${dog_name} (${dropDate} - ${pickDate}).${reasonSuffix} Please feel free to reach out with any questions. — Kim & Estee`;
    } else if (type === "paid") {
      // Sent when admin marks a stay Paid (Sept 30, 2026, on request) -
      // the same fixed Google review short link sms_billing already uses.
      message = `Hi ${firstName}! We received your payment. Thank you!\n\nIf you have not done so already, please leave us a review: https://g.page/r/CX9YK-LEWX_nEAI/review\n\nThanks for choosing Bayview Boarding, and we'll see you next time!\n\n— Kim & Estee`;
    } else if (type === "cancelled") {
      // A client cancelled from My Stays (Oct 29, 2026).
      message = `Hi ${firstName}! Your stay for ${dog_name} (${dropDate} - ${pickDate}) has been cancelled.${templateVars.cancellationFeeNote}\n— Kim & Estee`;
    } else if (type === "statement") {
      // One text covering all of an owner's unbilled stays (Dec 9, 2026).
      // The admin panel always sends the Statement template; this is
      // only the fallback, same wording as its default.
      message = `Hi ${firstName}! Thank you for visiting Bayview Boarding. Here is your statement for all stays not yet billed:\n${billing_breakdown || ""}\nTotal: $${formatDollars(final_cost)}\n${PAYMENT_LINE}\n— Kim & Estee`;
    } else if (type === "daycare_billing") {
      // An admin-booked daycare day (Dec 9, 2026) - fallback only, same
      // wording as the Daycare Billing template's default.
      message = `Hi ${firstName}! Thank you for bringing ${dog_name} to daycare at Bayview Boarding on ${dropDate}. Here's your billing detail:\n${billing_breakdown || ""}\nTotal: $${formatDollars(final_cost)}\n${PAYMENT_LINE}\n— Kim & Estee`;
    } else if (type === "extra_charges") {
      // The request card's Resend Confirmation (Dec 23, 2026) - fallback
      // only, same wording as the Extra Charges template's default.
      message = `Hi ${firstName}! Before we confirm ${dog_name}'s stay (${dropDate} to ${pickDate}), here are the extra charges for the feeding you described:\n${extraChargesText}\nUpdated estimated total: $${formatDollars(estimated_cost)}.\nPlease reply in our group text with Kim & Estee to confirm. — Kim & Estee`;
    } else if (type === "cancellation_fee") {
      // Admin billing that cancellation's fee (Oct 29, 2026) - its own
      // text, since the regular billing one thanks them for a visit.
      const breakdownBlock = billing_breakdown ? `\n${billing_breakdown}` : "";
      message = `Hi ${firstName}! Here's the cancellation fee for ${dog_name}'s stay (${dropDate} - ${pickDate}), per our cancellation policy:${breakdownBlock}\nTotal: $${formatDollars(final_cost)}\n\n— Kim & Estee`;
    } else {
      // Default: confirmation
      message = `Hi ${firstName}! ${dog_name}'s stay at Bayview Boarding is confirmed. Drop-off: ${dropDate} at ${dropTimeStr}. Pick-up: ${pickDate} at ${pickTimeStr}. Estimated cost: $${formatDollars(estimated_cost)}.${templateVars.extraChargesNote} — Kim & Estee`;
    }

    // The shared "Text Message Footer" (Sept 18, 2026) - one admin-edited
    // block ("Reply STOP to opt out...") appended here, once, to every
    // outbound message regardless of type or whether a custom
    // message_template was used, rather than living inside each of the 4
    // templates individually (where 4 independent copies inevitably drift
    // and, worse, would now duplicate this same text if left in place).
    if (footer) message = `${message}\n\n${fillTemplate(footer, templateVars)}`;

    const { ok, result } = await sendTwilioSms(toE164(owner_phone), message);
    console.log("Twilio response:", JSON.stringify(result));

    if (!ok) {
      return json({ error: result }, 500);
    }

    // Awaited, not fire-and-forget: an Edge Function's runtime isn't
    // guaranteed to keep running once a response is returned, so a
    // background send here could just never go out. A failed copy still
    // can't fail the client send itself (already succeeded above) -
    // notifyOwnersOfClientText only logs its own errors.
    const adminNote = type === "request_received" ? await intakeScoreNote(stay_id) : "";
    await notifyOwnersOfClientText(owner_name, owner_phone, message, [primaryPhone, secondaryPhone], adminNote);

    return json({ success: true, sid: (result as { sid?: string }).sid });
  } catch (err) {
    console.error("Function error:", err);
    return json({ error: (err as Error).message }, 500);
  }
}

if (import.meta.main) {
  serve(handleRequest);
}
