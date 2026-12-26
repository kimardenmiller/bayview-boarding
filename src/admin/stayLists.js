// Builds every admin stay list from admin-data's dog tree (Dec 9, 2026 -
// split out of AdminPanel.js for the tabbed redesign; Current, Upcoming,
// statements and Clients added the same day).
// Pure: no React, no network - every tab reads the same result through
// the AdminData provider.
//
// admin-data returns dogs (each with its own `stays` array), so a shared
// multi-dog booking appears once per dog. Every list here dedupes by stay
// id, collecting each dog's name and frozen per-stay snapshot (perDog).

import { buildStatement, todayISO } from '../calc';

// A cancelled stay either owes a fee or doesn't: none was charged, it was
// waived, or it's been paid. Only an owed one shows up in Unbilled
// Stays/Awaiting Payment.
export function cancellationFeeOwed(s) {
  return s.approval_status === 'cancelled' && Number(s.cancellation_fee) > 0 && !s.cancellation_fee_waived_at;
}

// Each dog's own frozen breed/DOB/aggression/health snapshot for a
// specific stay, plus its photos.
// A dog's most recent intake score (Dec 26, 2026) for the top of its
// Clients page entry: the newest-check-in stay that has one.
export function latestIntakeScore(stays) {
  const scored = (stays || []).filter(s => s.intake_score != null)
    .sort((a, b) => (b.check_in || '').localeCompare(a.check_in || ''));
  return scored.length
    ? { intake_score: scored[0].intake_score, intake_breakdown: scored[0].intake_breakdown ?? null, intake_check_in: scored[0].check_in }
    : { intake_score: null, intake_breakdown: null, intake_check_in: null };
}

export function perDogEntryFor(d, s) {
  return {
    name: d.name, breed: s.breed, dob: s.dob,
    aggression_history: s.aggression_history, aggression_detail: s.aggression_detail,
    health_concerns: s.health_concerns, health_detail: s.health_detail,
    behaviors: s.behaviors, recall: s.recall, recall_detail: s.recall_detail,
    eats_extras: s.eats_extras, feeding_detail: s.feeding_detail,
    // The intake score (Dec 26, 2026), saved at submission, and its answers.
    hike_miles: s.hike_miles, weight_lbs: s.weight_lbs, medication_count: s.medication_count,
    house_trained: s.house_trained, fresh_food_count: s.fresh_food_count, topper_count: s.topper_count,
    intake_score: s.intake_score ?? null, intake_breakdown: s.intake_breakdown ?? null,
    photoUrls: s.photoUrls || [],
    // The dog's own CURRENT flag and private notes (Dec 23, 2026), not a
    // per-stay snapshot - a request card warns for a dog flagged today.
    doNotRebook: !!d.do_not_rebook, adminNotes: d.admin_notes || '',
  };
}

// A client's key: their owner id, or phone for an older response.
export function ownerKeyOf(owner) {
  return owner?.id || owner?.phone || null;
}

// Every stay matching `keep`, deduped by stay id, as the card-ready shape
// (stay fields + dogNames + perDog + ownerName/ownerPhone/ownerKey).
function collectStays(dogs, keep) {
  const byId = new Map();
  dogs.forEach(d => {
    (d.stays || []).forEach(s => {
      if (!keep(s)) return;
      if (byId.has(s.id)) {
        const entry = byId.get(s.id);
        entry.dogNames.push(d.name);
        entry.perDog.push(perDogEntryFor(d, s));
      } else {
        byId.set(s.id, {
          ...s, dogNames: [d.name], perDog: [perDogEntryFor(d, s)],
          ownerName: d.owner?.name, ownerPhone: d.owner?.phone, ownerKey: ownerKeyOf(d.owner),
        });
      }
    });
  });
  return Array.from(byId.values());
}

const byCheckIn = (a, b) => a.check_in.localeCompare(b.check_in);
const newestFirst = (a, b) => b.check_in.localeCompare(a.check_in);

// `today` is a local YYYY-MM-DD (calc.js todayISO), passed in for tests.
export function buildStayLists(dogs, today = todayISO()) {
  // Requests: never-decided stays, earliest check-in first.
  const pendingRequests = collectStays(dogs, s => s.approval_status === 'pending').sort(byCheckIn);

  // A client's date change from My Stays carries replaces_stay_id -
  // approving it cancels the original server-side. These let both cards
  // say so.
  const stayById = new Map();
  const replacedByStayId = new Map();
  dogs.forEach(d => (d.stays || []).forEach(s => {
    stayById.set(s.id, s);
    if (s.replaces_stay_id && s.approval_status === 'approved') replacedByStayId.set(s.replaces_stay_id, s);
  }));

  // Current: dogs here now (checked in today or earlier, checking out
  // today or later), soonest pickup first. Upcoming: approved, not
  // started yet. Neither is unbilled, so neither goes on a statement.
  const currentStays = collectStays(dogs, s =>
    s.approval_status === 'approved' && s.check_in <= today && s.check_out >= today
  ).sort((a, b) => a.check_out.localeCompare(b.check_out) || (a.pickup_time || '').localeCompare(b.pickup_time || ''));
  const upcomingStays = collectStays(dogs, s =>
    s.approval_status === 'approved' && s.check_in > today
  ).sort(byCheckIn);

  // Unbilled (Dec 9, 2026 - finished stays only, no longer any date):
  // approved stays that checked out before today and were never billed,
  // plus owed cancellation fees not yet billed.
  const unbilledStays = collectStays(dogs, s => !s.billed_at && (
    (s.approval_status === 'approved' && s.check_out < today) || cancellationFeeOwed(s)
  )).sort(byCheckIn);

  // Awaiting Payment: billed but not yet marked paid. Stays billed on
  // one statement are grouped into one statement entry, paid together.
  const awaiting = collectStays(dogs, s =>
    (s.approval_status === 'approved' || cancellationFeeOwed(s)) && s.billed_at && !s.paid_at
  ).sort(byCheckIn);
  const awaitingPaymentStays = awaiting.filter(s => !s.statement_id);
  const statementsById = new Map();
  awaiting.filter(s => s.statement_id).forEach(s => {
    if (!statementsById.has(s.statement_id)) {
      statementsById.set(s.statement_id, {
        statementId: s.statement_id, ownerName: s.ownerName, ownerPhone: s.ownerPhone, ownerKey: s.ownerKey,
        billedAt: s.billed_at, stays: [],
      });
    }
    statementsById.get(s.statement_id).stays.push(s);
  });
  const awaitingStatements = Array.from(statementsById.values()).map(st => ({ ...st, ...buildStatement(st.stays) }));

  // Past Stays: paid stays, denied requests, and settled cancellations,
  // grouped by owner (one row per owner, newest stay first). A row opens
  // that owner's page in Clients.
  const isPast = s => {
    const isPaid = s.approval_status === 'approved' && s.billed_at && s.paid_at;
    const isDenied = s.approval_status === 'denied';
    const isSettledCancellation = s.approval_status === 'cancelled' && (!cancellationFeeOwed(s) || s.paid_at);
    return isPaid || isDenied || isSettledCancellation;
  };
  const pastByOwner = new Map();
  collectStays(dogs, isPast).forEach(s => {
    if (!s.ownerKey) return;
    if (!pastByOwner.has(s.ownerKey)) {
      pastByOwner.set(s.ownerKey, { ownerKey: s.ownerKey, ownerName: s.ownerName, ownerPhone: s.ownerPhone, stays: [] });
    }
    pastByOwner.get(s.ownerKey).stays.push(s);
  });
  const pastStaysOwners = Array.from(pastByOwner.values()).map(o => ({
    ...o,
    dogNames: [...new Set(o.stays.flatMap(s => s.dogNames))],
    stays: o.stays.sort(newestFirst),
  }));

  // Clients: every owner with a dog on file, with their dogs' current
  // profiles and every stay of theirs (newest first).
  const clientsByKey = new Map();
  dogs.forEach(d => {
    const key = ownerKeyOf(d.owner);
    if (!key) return;
    if (!clientsByKey.has(key)) {
      clientsByKey.set(key, {
        key, id: d.owner.id || null, name: d.owner.name, phone: d.owner.phone,
        email: d.owner.email, vetName: d.owner.vet_name,
        daycareEnabled: !!d.owner.daycare_enabled, daycareRate: d.owner.daycare_rate ?? null,
        adminNotes: d.owner.admin_notes || '',
        dogs: [], dogRecords: [],
      });
    }
    const c = clientsByKey.get(key);
    c.dogs.push({
      id: d.id, name: d.name, breed: d.breed, dob: d.dob, spay_neuter: d.spay_neuter,
      aggression_history: d.aggression_history, aggression_detail: d.aggression_detail,
      health_concerns: d.health_concerns, health_detail: d.health_detail,
      behaviors: d.behaviors, recall: d.recall, recall_detail: d.recall_detail,
      eats_extras: d.eats_extras, feeding_detail: d.feeding_detail,
      hike_miles: d.hike_miles, weight_lbs: d.weight_lbs, medication_count: d.medication_count,
      house_trained: d.house_trained, fresh_food_count: d.fresh_food_count, topper_count: d.topper_count,
      admin_notes: d.admin_notes || '', do_not_rebook: !!d.do_not_rebook,
      ...latestIntakeScore(d.stays),
    });
    c.dogRecords.push(d);
  });
  const clients = Array.from(clientsByKey.values()).map(({ dogRecords, ...c }) => ({
    ...c,
    stays: collectStays(dogRecords, () => true).sort(newestFirst),
    unbilled: unbilledStays.filter(s => s.ownerKey === c.key),
  })).sort((a, b) => (a.name || '').localeCompare(b.name || ''));

  return {
    pendingRequests, stayById, replacedByStayId, currentStays, upcomingStays,
    unbilledStays, awaitingPaymentStays, awaitingStatements, pastStaysOwners, clients,
  };
}
