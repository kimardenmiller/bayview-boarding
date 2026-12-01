import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Sends the "we'll see you tomorrow for pickup" text, exactly 24 hours
// before each stay's own actual pickup moment (check_out + pickup_time,
// Sept 26, 2026, on request - "send the pickup reminder exactly when
// the stay is 24 hours away") - the pickup-side counterpart to
// send-reminders (drop-off). Originally ran once a day at a fixed cron
// time and matched on calendar date alone ("check_out is tomorrow"),
// which sent anywhere from ~21 to 33+ hours early depending on
// pickup_time; "due" is now a real 24-hour window computed by Postgres
// (due_pickup_reminder_stay_ids - see that migration for why this can't
// be done reliably in plain JS against a named timezone), checked by
// the cron job every 15 minutes instead of once a day.
//
// Since Nov 30, 2026 each run also sends a second, 2-hour "your pickup
// time is almost here - group-text us your ETA" text (type
// "pickup_soon", settings.sms_pickup_soon, pickup_soon_reminder_sent_at)
// - see runPass below.
//
// Not client-invoked - only the cron job should ever call this, so it's
// deployed with --no-verify-jwt and checks its own shared secret
// (CRON_SECRET, same one send-reminders uses - see that migration for
// how it's set up without ever being committed).
const CRON_SECRET = Deno.env.get("CRON_SECRET")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

interface DueStay {
  id: string;
  check_out: string;
  pickup_time: string | null;
  owners: { name: string; phone: string } | null;
  stay_dogs: { name: string }[];
}

interface Pass {
  rpc: string;
  type: string;
  template: string | undefined;
  sentColumn: string;
}

// deno-lint-ignore no-explicit-any
async function runPass(supabase: any, pass: Pass): Promise<{ found: number; sent: number; failed: number }> {
  const { data: dueIds, error: dueErr } = await supabase.rpc(pass.rpc);
  if (dueErr) throw dueErr;
  const ids = (dueIds ?? []) as string[];

  const { data: dueStays, error: queryErr } = ids.length === 0
    ? { data: [] as DueStay[], error: null }
    : await supabase
      .from("stays")
      .select("id, check_out, pickup_time, owners(name, phone), stay_dogs(name)")
      .in("id", ids);
  if (queryErr) throw queryErr;

  let sent = 0;
  let failed = 0;

  for (const stay of (dueStays ?? []) as unknown as DueStay[]) {
    const owner = stay.owners;
    const dogNames = (stay.stay_dogs ?? []).map((d) => d.name).join(" & ");
    if (!owner || !dogNames) {
      failed++;
      continue;
    }

    const res = await fetch(`${SUPABASE_URL}/functions/v1/send-confirmation`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({
        type: pass.type,
        owner_name: owner.name,
        owner_phone: owner.phone,
        dog_name: dogNames,
        check_out: stay.check_out,
        pickup_time: stay.pickup_time,
        message_template: pass.template,
      }),
    });

    if (!res.ok) {
      failed++;
      continue;
    }

    const { error: updateErr } = await supabase
      .from("stays")
      .update({ [pass.sentColumn]: new Date().toISOString() })
      .eq("id", stay.id);
    if (updateErr) {
      // The text went out but we couldn't record it - log loudly so
      // this doesn't silently resend forever, but don't count it as a
      // failed *send*.
      console.error(`send-pickup-reminders: sent but failed to mark ${pass.sentColumn} for stay ${stay.id}:`, updateErr);
    }
    sent++;
  }

  return { found: (dueStays ?? []).length, sent, failed };
}

export async function handleRequest(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response("ok");
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }
  if (req.headers.get("x-cron-secret") !== CRON_SECRET) {
    return json({ error: "Unauthorized" }, 401);
  }

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // Both pickup-reminder wordings are admin-editable (settings table) -
    // fetched once per run, passed through to send-confirmation (which
    // has no DB access of its own). Falls back to send-confirmation's
    // own hardcoded default if this read fails, rather than blocking
    // reminders entirely over a settings hiccup.
    const { data: settingsRow } = await supabase
      .from("settings")
      .select("sms_pickup_reminder, sms_pickup_soon")
      .eq("id", true)
      .maybeSingle();

    // Two passes per run (Nov 30, 2026, on request - a second text 2
    // hours before pickup asking the owner to group-text their ETA once
    // en route): the original 24-hour "see you tomorrow" reminder, then
    // the 2-hour "almost here" one. Each has its own due-function
    // (migrations - Postgres does the DST-safe Pacific-time comparison)
    // and its own sent-at column, so neither can double-send. The 24-hour
    // function skips anything already inside 2 hours, so a last-minute
    // stay only ever gets the 2-hour text.
    const tomorrow = await runPass(supabase, {
      rpc: "due_pickup_reminder_stay_ids",
      type: "pickup",
      template: settingsRow?.sms_pickup_reminder,
      sentColumn: "pickup_reminder_sent_at",
    });
    const soon = await runPass(supabase, {
      rpc: "due_pickup_soon_reminder_stay_ids",
      type: "pickup_soon",
      template: settingsRow?.sms_pickup_soon,
      sentColumn: "pickup_soon_reminder_sent_at",
    });

    // The 24-hour pass's counts stay at the top level (unchanged shape);
    // the 2-hour pass's go under "soon".
    return json({ ...tomorrow, soon });
  } catch (err) {
    console.error("send-pickup-reminders error:", err);
    return json({ error: (err as Error).message }, 500);
  }
}

// Only actually start listening when run directly (as Supabase does in
// deployment) - not when imported by a test file.
if (import.meta.main) {
  serve(handleRequest);
}
