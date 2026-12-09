// Builds every admin stay list from admin-data's dog tree (Dec 9, 2026 -
// split out of AdminPanel.js for the tabbed redesign, logic unchanged).
// Pure: no React, no network - every tab reads the same result through
// the AdminData provider.
//
// admin-data returns dogs (each with its own `stays` array), so a shared
// multi-dog booking appears once per dog. Every list here dedupes by stay
// id, collecting each dog's name and frozen per-stay snapshot (perDog).

// A cancelled stay either owes a fee or doesn't: none was charged, it was
// waived, or it's been paid. Only an owed one shows up in Unbilled
// Stays/Awaiting Payment.
export function cancellationFeeOwed(s) {
  return s.approval_status === 'cancelled' && Number(s.cancellation_fee) > 0 && !s.cancellation_fee_waived_at;
}

// Each dog's own frozen breed/DOB/aggression/health snapshot for a
// specific stay, plus its photos.
export function perDogEntryFor(d, s) {
  return {
    name: d.name, breed: s.breed, dob: s.dob,
    aggression_history: s.aggression_history, aggression_detail: s.aggression_detail,
    health_concerns: s.health_concerns, health_detail: s.health_detail,
    photoUrls: s.photoUrls || [],
  };
}

// Every stay matching `keep`, deduped by stay id, as the card-ready shape
// (stay fields + dogNames + perDog + ownerName/ownerPhone).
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
          ownerName: d.owner?.name, ownerPhone: d.owner?.phone,
        });
      }
    });
  });
  return Array.from(byId.values());
}

const byCheckIn = (a, b) => a.check_in.localeCompare(b.check_in);

export function buildStayLists(dogs) {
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

  // Unbilled: approved but never billed (any date), plus owed
  // cancellation fees not yet billed.
  const unbilledStays = collectStays(dogs, s =>
    (s.approval_status === 'approved' || cancellationFeeOwed(s)) && !s.billed_at
  ).sort(byCheckIn);

  // Awaiting Payment: billed but not yet marked paid.
  const awaitingPaymentStays = collectStays(dogs, s =>
    (s.approval_status === 'approved' || cancellationFeeOwed(s)) && s.billed_at && !s.paid_at
  ).sort(byCheckIn);

  // Past Stays: paid stays, denied requests, and settled cancellations,
  // grouped by owner (one row per owner, newest stay first).
  const pastStaysByOwnerPhone = new Map();
  dogs.forEach(d => {
    const phone = d.owner?.phone;
    if (!phone) return;
    (d.stays || []).forEach(s => {
      const isPaid = s.approval_status === 'approved' && s.billed_at && s.paid_at;
      const isDenied = s.approval_status === 'denied';
      const isSettledCancellation = s.approval_status === 'cancelled' && (!cancellationFeeOwed(s) || s.paid_at);
      if (!isPaid && !isDenied && !isSettledCancellation) return;
      if (!pastStaysByOwnerPhone.has(phone)) {
        pastStaysByOwnerPhone.set(phone, { ownerName: d.owner?.name, ownerPhone: phone, staysById: new Map() });
      }
      const perDogEntry = perDogEntryFor(d, s);
      const owner = pastStaysByOwnerPhone.get(phone);
      if (owner.staysById.has(s.id)) {
        const existing = owner.staysById.get(s.id);
        existing.dogNames.push(d.name);
        existing.perDog.push(perDogEntry);
      } else {
        owner.staysById.set(s.id, { ...s, dogNames: [d.name], perDog: [perDogEntry], ownerName: d.owner?.name, ownerPhone: phone });
      }
    });
  });
  const pastStaysOwners = Array.from(pastStaysByOwnerPhone.values()).map(o => ({
    ownerName: o.ownerName,
    ownerPhone: o.ownerPhone,
    dogNames: [...new Set(Array.from(o.staysById.values()).flatMap(s => s.dogNames))],
    stays: Array.from(o.staysById.values()).sort((a, b) => b.check_in.localeCompare(a.check_in)),
  }));

  return { pendingRequests, stayById, replacedByStayId, unbilledStays, awaitingPaymentStays, pastStaysOwners };
}
