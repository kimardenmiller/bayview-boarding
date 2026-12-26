import { assertEquals, assert } from 'https://deno.land/std@0.168.0/testing/asserts.ts';
import { FakeTime } from 'https://deno.land/std@0.168.0/testing/time.ts';

// See receive-sms/index.test.ts for why this needs a dynamic import: the
// module reads SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY from env at import
// time, so they must be set first.
const SUPABASE_URL = 'https://example.supabase.co';
Deno.env.set('SUPABASE_URL', SUPABASE_URL);
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');

const { handleRequest } = await import('./index.ts');

// A minimal in-memory stand-in for the PostgREST endpoints submit-booking
// talks to (owners/dogs/stays/stay_dogs), routed by table + HTTP method,
// so tests exercise the real find-or-create logic without hitting a real
// database or a real Supabase project.
function stubSupabase() {
  const db = {
    owners: [] as Record<string, unknown>[],
    dogs: [] as Record<string, unknown>[],
    stays: [] as Record<string, unknown>[],
    stayDogs: [] as Record<string, unknown>[],
    portalSessions: [] as Record<string, unknown>[],
  };
  let ownerSeq = 0, dogSeq = 0, staySeq = 0;
  const calls: { method: string; table: string; body: unknown }[] = [];

  function eqValue(params: URLSearchParams, key: string): string | null {
    const raw = params.get(key);
    if (!raw || !raw.startsWith('eq.')) return null;
    return decodeURIComponent(raw.slice(3));
  }

  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = (init?.method || 'GET').toUpperCase();
    const rawBody = init?.body ? String(init.body) : undefined;
    const body = rawBody ? JSON.parse(rawBody) : undefined;
    const table = url.pathname.split('/').pop()!;
    calls.push({ method, table, body });

    if (table === 'owners') {
      if (method === 'GET') {
        const phone = eqValue(url.searchParams, 'phone');
        const rows = db.owners.filter((o) => o.phone === phone);
        return new Response(JSON.stringify(rows.map((o) => ({ id: o.id }))), { status: 200 });
      }
      if (method === 'POST') {
        const row = { id: `owner-${++ownerSeq}`, ...body };
        db.owners.push(row);
        return new Response(JSON.stringify([{ id: row.id }]), { status: 201 });
      }
      if (method === 'PATCH') {
        const id = eqValue(url.searchParams, 'id');
        const row = db.owners.find((o) => o.id === id);
        if (row) Object.assign(row, body);
        return new Response(JSON.stringify([]), { status: 200 });
      }
    }

    if (table === 'dogs') {
      if (method === 'GET') {
        const ownerId = eqValue(url.searchParams, 'owner_id');
        const rows = db.dogs.filter((d) => d.owner_id === ownerId);
        return new Response(JSON.stringify(rows.map((d) => ({ id: d.id, name: d.name, photo_paths: d.photo_paths ?? [], aggression_detail: d.aggression_detail ?? null, health_detail: d.health_detail ?? null, behaviors: d.behaviors ?? null, recall_detail: d.recall_detail ?? null, feeding_detail: d.feeding_detail ?? null }))), { status: 200 });
      }
      if (method === 'POST') {
        const row = { id: `dog-${++dogSeq}`, ...body };
        db.dogs.push(row);
        return new Response(JSON.stringify([{ id: row.id }]), { status: 201 });
      }
      if (method === 'PATCH') {
        const id = eqValue(url.searchParams, 'id');
        const row = db.dogs.find((d) => d.id === id);
        if (row) Object.assign(row, body);
        return new Response(JSON.stringify([]), { status: 200 });
      }
    }

    // A date-change request's session + original-stay checks (Oct 30, 2026).
    if (table === 'portal_sessions' && method === 'GET') {
      const hash = eqValue(url.searchParams, 'token_hash');
      const now = new Date().toISOString();
      const rows = db.portalSessions.filter((r) => r.token_hash === hash && String(r.expires_at) > now);
      return new Response(JSON.stringify(rows.map((r) => ({ owner_id: r.owner_id }))), { status: 200 });
    }
    if (table === 'stays' && method === 'GET') {
      const id = eqValue(url.searchParams, 'id');
      const ownerId = eqValue(url.searchParams, 'owner_id');
      const rows = db.stays.filter((r) => r.id === id && r.owner_id === ownerId);
      return new Response(JSON.stringify(rows), { status: 200 });
    }

    if (table === 'stays' && method === 'POST') {
      const row = { id: `stay-${++staySeq}`, submitted_at: new Date().toISOString(), ...body };
      db.stays.push(row);
      return new Response(JSON.stringify([row]), { status: 201 });
    }

    if (table === 'stay_dogs' && method === 'POST') {
      const rows = Array.isArray(body) ? body : [body];
      db.stayDogs.push(...rows);
      return new Response(JSON.stringify([]), { status: 201 });
    }

    throw new Error(`stubSupabase: unhandled request ${method} ${url.pathname}`);
  }) as typeof fetch;

  return { db, calls, restore: () => { globalThis.fetch = original; } };
}

// Relative to whenever the suite actually runs, not a hardcoded literal
// - a fixed past-tense "2026-10-01"/"2026-10-03" here is exactly the bug
// class this guards against (see FIXES.txt's Oct 8, 2026 entry): once
// real time passed those dates, every test relying on this default
// started getting a real 400 "check-in date is in the past" rejection
// instead of the 200 it expected. UTC-based (not Pacific/local) since
// validBooking() sets no clientTimezone override, so the function's own
// "today" falls back to UTC too (see the test below that exercises that
// fallback explicitly).
function tomorrowUTC(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
function daysFromNowUTC(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function validBooking(overrides: Record<string, unknown> = {}) {
  return {
    owner: { name: 'Kim Miller', phone: '4155550100', email: 'kim@test.com', vetName: 'Marin Pet Hospital' },
    dogs: [{ name: 'Rex', breed: 'Labrador', dob: '2020-01-01', spayNeuter: 'yes' }],
    checkIn: tomorrowUTC(),
    checkOut: daysFromNowUTC(3),
    dropTime: '09:00',
    pickupTime: '09:00',
    notes: '',
    estimatedCost: 210,
    signature: 'Kim Miller',
    waiverSnapshot: [{ title: 'Risks & Releases', body: 'Test waiver text.' }],
    ...overrides,
  };
}

function postRequest(body: unknown): Request {
  return new Request('https://example.supabase.co/functions/v1/submit-booking', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

Deno.test('rejects non-POST requests', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(new Request('https://x/functions/v1/submit-booking', { method: 'GET' }));
    assertEquals(res.status, 405);
    assertEquals(stub.calls.length, 0);
  } finally {
    stub.restore();
  }
});

Deno.test('rejects a booking missing required fields, without touching the database', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({ owner: { name: 'Kim' } }));
    assertEquals(res.status, 400);
    const data = await res.json();
    assert(data.error.includes('owner.phone'));
    assert(data.error.includes('dogs'));
    assert(data.error.includes('checkIn'));
    assertEquals(stub.calls.length, 0);
  } finally {
    stub.restore();
  }
});

Deno.test('rejects a booking with no waiver snapshot, without touching the database', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest(validBooking({ waiverSnapshot: undefined })));
    assertEquals(res.status, 400);
    const data = await res.json();
    assert(data.error.includes('waiverSnapshot'));
    assertEquals(stub.calls.length, 0);
  } finally {
    stub.restore();
  }
});

Deno.test('rejects a booking with an empty waiver snapshot array', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest(validBooking({ waiverSnapshot: [] })));
    assertEquals(res.status, 400);
    const data = await res.json();
    assert(data.error.includes('waiverSnapshot'));
  } finally {
    stub.restore();
  }
});

Deno.test('rejects a dog missing name/breed', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest(validBooking({ dogs: [{ name: '', breed: '' }] })));
    assertEquals(res.status, 400);
    const data = await res.json();
    assert(data.error.includes('dogs[0].name'));
    assert(data.error.includes('dogs[0].breed'));
  } finally {
    stub.restore();
  }
});

Deno.test('rejects a check-in date in the past, without touching the database', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest(validBooking({ checkIn: '2020-01-01', checkOut: '2020-01-02' })));
    assertEquals(res.status, 400);
    const data = await res.json();
    assert(data.error.includes('checkIn'));
    assertEquals(stub.calls.length, 0);
  } finally {
    stub.restore();
  }
});

Deno.test('rejects a check-out before check-in, without touching the database', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest(validBooking({ checkIn: '2026-10-05', checkOut: '2026-10-01' })));
    assertEquals(res.status, 400);
    const data = await res.json();
    assert(data.error.includes('checkOut'));
    assertEquals(stub.calls.length, 0);
  } finally {
    stub.restore();
  }
});

Deno.test('rejects a same-day pick-up at or before drop-off, without touching the database', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest(validBooking({
      checkIn: '2026-10-01', checkOut: '2026-10-01', dropTime: '17:00', pickupTime: '09:00',
    })));
    assertEquals(res.status, 400);
    const data = await res.json();
    assert(data.error.includes('pickupTime'));
    assertEquals(stub.calls.length, 0);
  } finally {
    stub.restore();
  }
});

Deno.test('allows an evening drop-off and a next-morning pick-up across different days', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest(validBooking({
      checkIn: tomorrowUTC(), checkOut: daysFromNowUTC(2), dropTime: '17:00', pickupTime: '09:00',
    })));
    assertEquals(res.status, 200);
  } finally {
    stub.restore();
  }
});

Deno.test('computes "today" from clientTimezone, not UTC - accepts a same-day Pacific booking made in the evening', async () => {
  // 06:00 UTC = 11pm PDT the previous evening. A plain UTC "today" would
  // be one calendar day ahead of Pacific's actual today, and would wrongly
  // reject a checkIn of that Pacific today as "in the past" - exactly the
  // bug this guards against (see todayISO's comment).
  const time = new FakeTime('2026-03-16T06:00:00Z');
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest(validBooking({
      checkIn: '2026-03-15', checkOut: '2026-03-16', clientTimezone: 'America/Los_Angeles',
    })));
    assertEquals(res.status, 200);
  } finally {
    time.restore();
    stub.restore();
  }
});

Deno.test('still rejects a date genuinely before the client\'s local today', async () => {
  const time = new FakeTime('2026-03-16T06:00:00Z'); // Pacific "today" is Mar 15
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest(validBooking({
      checkIn: '2026-03-14', checkOut: '2026-03-15', clientTimezone: 'America/Los_Angeles',
    })));
    assertEquals(res.status, 400);
    assertEquals(stub.calls.length, 0);
  } finally {
    time.restore();
    stub.restore();
  }
});

Deno.test('falls back to UTC "today" when clientTimezone is missing or invalid', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest(validBooking({
      checkIn: '2020-01-01', checkOut: '2020-01-02', clientTimezone: 'Not/ARealZone',
    })));
    assertEquals(res.status, 400); // still rejected as past, just via the UTC fallback
  } finally {
    stub.restore();
  }
});

Deno.test('a new owner with a new dog creates one owner, one dog, one stay, one link', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest(validBooking()));
    assertEquals(res.status, 200);
    const data = await res.json();

    assertEquals(stub.db.owners.length, 1);
    assertEquals(stub.db.dogs.length, 1);
    assertEquals(stub.db.stays.length, 1);
    assertEquals(stub.db.stayDogs.length, 1);
    assertEquals(stub.db.owners[0].vet_name, 'Marin Pet Hospital');
    assertEquals(stub.db.stays[0].number_of_dogs, 1);
    // the waiver snapshot is stored verbatim, exactly as submitted - not
    // re-derived from the current waiver.js at read time (see the
    // migration for why that distinction matters)
    assertEquals(stub.db.stays[0].waiver_snapshot, [{ title: 'Risks & Releases', body: 'Test waiver text.' }]);

    assertEquals(data.stay.owner_name, 'Kim Miller');
    assertEquals(data.stay.dog_names, ['Rex']);
    // A submission is a request now, not an instant booking (Sept 21,
    // 2026) - admin approves/denies it from the new Requests section.
    assertEquals(stub.db.stays[0].approval_status, 'pending');
    assertEquals(data.stay.approval_status, 'pending');
  } finally {
    stub.restore();
  }
});

Deno.test('a booking with multiple dogs creates a dog + link per dog', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest(validBooking({
      dogs: [
        { name: 'Rex', breed: 'Labrador' },
        { name: 'Fido', breed: 'Poodle' },
      ],
    })));
    assertEquals(res.status, 200);
    const data = await res.json();

    assertEquals(stub.db.dogs.length, 2);
    assertEquals(stub.db.stayDogs.length, 2);
    assertEquals(stub.db.stays[0].number_of_dogs, 2);
    assertEquals(data.stay.dog_names, ['Rex', 'Fido']);
  } finally {
    stub.restore();
  }
});

Deno.test('a returning owner (same phone) updates their existing owner record instead of duplicating', async () => {
  const stub = stubSupabase();
  try {
    await handleRequest(postRequest(validBooking()));
    const res2 = await handleRequest(postRequest(validBooking({
      owner: { name: 'Kim Miller', phone: '4155550100', email: 'kim@test.com', vetName: 'Marin Pet Hospital' },
      dogs: [{ name: 'Rex', breed: 'Labrador' }],
    })));
    assertEquals(res2.status, 200);

    assertEquals(stub.db.owners.length, 1); // still just the one owner
    assertEquals(stub.db.stays.length, 2);  // but a second stay
  } finally {
    stub.restore();
  }
});

Deno.test('a returning dog (same owner, case-insensitive name match) updates instead of duplicating', async () => {
  const stub = stubSupabase();
  try {
    await handleRequest(postRequest(validBooking({ dogs: [{ name: 'Rex', breed: 'Labrador' }] })));
    await handleRequest(postRequest(validBooking({ dogs: [{ name: 'REX', breed: 'Labrador Retriever' }] })));

    assertEquals(stub.db.dogs.length, 1); // matched case-insensitively, not duplicated
    assertEquals(stub.db.dogs[0].breed, 'Labrador Retriever'); // profile updated to the latest values
  } finally {
    stub.restore();
  }
});

Deno.test('stay_dogs carries a frozen snapshot of what was declared for that stay, separate from the current profile', async () => {
  const stub = stubSupabase();
  try {
    // First stay: aggression "no". Second stay (same dog, matched by name): aggression "yes".
    await handleRequest(postRequest(validBooking({
      dogs: [{ name: 'Rex', breed: 'Labrador', aggressionHistory: 'no' }],
    })));
    await handleRequest(postRequest(validBooking({
      dogs: [{ name: 'Rex', breed: 'Labrador', aggressionHistory: 'yes', aggressionDetail: 'Growls at the mail carrier' }],
    })));

    assertEquals(stub.db.dogs.length, 1); // one profile, matched across both stays
    assertEquals(stub.db.dogs[0].aggression_history, 'yes'); // profile holds only the latest

    assertEquals(stub.db.stayDogs.length, 2);
    assertEquals(stub.db.stayDogs[0].aggression_history, 'no');       // first stay's signed snapshot is untouched
    assertEquals(stub.db.stayDogs[1].aggression_history, 'yes');
    assertEquals(stub.db.stayDogs[1].aggression_detail, 'Growls at the mail carrier');
    assertEquals(stub.db.stayDogs[0].name, 'Rex');
    assertEquals(stub.db.stayDogs[0].breed, 'Labrador');
  } finally {
    stub.restore();
  }
});

Deno.test('a Yes with an empty description keeps the note already on the profile, but the stay records it blank (Dec 23, 2026)', async () => {
  const stub = stubSupabase();
  try {
    await handleRequest(postRequest(validBooking({
      dogs: [{ name: 'Rex', breed: 'Labrador', aggressionHistory: 'yes', aggressionDetail: 'Nips at bikes', healthConcerns: 'yes', healthDetail: 'Arthritis' }],
    })));
    await handleRequest(postRequest(validBooking({
      dogs: [{ name: 'Rex', breed: 'Labrador', aggressionHistory: 'yes', aggressionDetail: '', healthConcerns: 'no', healthDetail: '' }],
    })));

    assertEquals(stub.db.dogs[0].aggression_detail, 'Nips at bikes'); // kept
    assertEquals(stub.db.dogs[0].health_concerns, 'no');
    assertEquals(stub.db.dogs[0].health_detail, null); // a No clears it
    assertEquals(stub.db.stayDogs[1].aggression_detail, null); // the stay's own record is what was typed
  } finally {
    stub.restore();
  }
});

Deno.test('behaviors, recall and feeding are saved on the profile and the stay snapshot (Dec 23, 2026)', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest(validBooking({
      dogs: [{
        name: 'Rex', breed: 'Labrador', behaviors: ' Pulls on leash ', recall: 'no', recallDetail: 'Sit, stay',
        eatsExtras: 'yes', feedingDetail: 'Fresh chicken twice a day',
      }],
    })));
    assertEquals(res.status, 200);
    for (const row of [stub.db.dogs[0], stub.db.stayDogs[0]]) {
      assertEquals(row.behaviors, 'Pulls on leash');
      assertEquals(row.recall, 'no');
      assertEquals(row.recall_detail, 'Sit, stay');
      assertEquals(row.eats_extras, 'yes');
      assertEquals(row.feeding_detail, 'Fresh chicken twice a day');
    }
    // A later booking that leaves the text blank keeps what's on the profile.
    await handleRequest(postRequest(validBooking({
      dogs: [{ name: 'Rex', breed: 'Labrador', behaviors: '', recall: 'yes', recallDetail: '', eatsExtras: 'yes', feedingDetail: '' }],
    })));
    assertEquals(stub.db.dogs[0].behaviors, 'Pulls on leash');
    assertEquals(stub.db.dogs[0].recall, 'yes');
    assertEquals(stub.db.dogs[0].recall_detail, 'Sit, stay');
    assertEquals(stub.db.dogs[0].feeding_detail, 'Fresh chicken twice a day');
    assertEquals(stub.db.stayDogs[1].behaviors, null);
  } finally {
    stub.restore();
  }
});

Deno.test('a bad recall or feeding answer is refused, writing nothing', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest(validBooking({ dogs: [{ name: 'Rex', breed: 'Lab', recall: 'sometimes' }] })));
    assertEquals(res.status, 400);
    assertEquals(stub.calls.length, 0);
  } finally {
    stub.restore();
  }
});

Deno.test('meet-and-greet choices are saved only for a new owner, and malformed ones are refused (Dec 23, 2026)', async () => {
  const stub = stubSupabase();
  try {
    const options = [{ date: daysFromNowUTC(2), time: '10:00' }, { date: daysFromNowUTC(3), time: null }];
    await handleRequest(postRequest(validBooking({ meetGreetOptions: options })));
    assertEquals(stub.db.stays[0].meet_greet_options, options);
    // Same phone again: a returning owner, so nothing is saved.
    await handleRequest(postRequest(validBooking({ meetGreetOptions: options })));
    assertEquals(stub.db.stays[1].meet_greet_options, null);
    // None offered.
    await handleRequest(postRequest(validBooking({ owner: { name: 'New', phone: '4155550111', email: 'n@test.com' }, meetGreetOptions: [] })));
    assertEquals(stub.db.stays[2].meet_greet_options, null);
    for (const bad of [[{ date: 'soon' }], [{ date: daysFromNowUTC(2), time: '10am' }], 'tuesday', [1, 2, 3]]) {
      const res = await handleRequest(postRequest(validBooking({ meetGreetOptions: bad })));
      assertEquals(res.status, 400, JSON.stringify(bad));
    }
  } finally {
    stub.restore();
  }
});

Deno.test('a dog\'s uploaded photos are saved to its profile and snapshotted onto stay_dogs (Sept 21-22, 2026)', async () => {
  const stub = stubSupabase();
  try {
    await handleRequest(postRequest(validBooking({
      dogs: [{ name: 'Rex', breed: 'Labrador', photoPaths: ['abc123.jpg', 'def456.jpg'] }],
    })));

    assertEquals(stub.db.dogs[0].photo_paths, ['abc123.jpg', 'def456.jpg']);
    assertEquals(stub.db.stayDogs[0].photo_paths, ['abc123.jpg', 'def456.jpg']);
  } finally {
    stub.restore();
  }
});

Deno.test('a returning dog\'s existing photos are kept if this submission doesn\'t include any new ones', async () => {
  const stub = stubSupabase();
  try {
    await handleRequest(postRequest(validBooking({
      dogs: [{ name: 'Rex', breed: 'Labrador', photoPaths: ['original.jpg'] }],
    })));
    await handleRequest(postRequest(validBooking({
      dogs: [{ name: 'Rex', breed: 'Labrador' }], // no photoPaths this time
    })));

    assertEquals(stub.db.dogs.length, 1);
    assertEquals(stub.db.dogs[0].photo_paths, ['original.jpg']); // never cleared
    assertEquals(stub.db.stayDogs[1].photo_paths, ['original.jpg']); // second stay's snapshot still shows it
  } finally {
    stub.restore();
  }
});

Deno.test('a returning dog\'s whole photo set is replaced when new ones are uploaded', async () => {
  const stub = stubSupabase();
  try {
    await handleRequest(postRequest(validBooking({
      dogs: [{ name: 'Rex', breed: 'Labrador', photoPaths: ['original.jpg'] }],
    })));
    await handleRequest(postRequest(validBooking({
      dogs: [{ name: 'Rex', breed: 'Labrador', photoPaths: ['new-1.jpg', 'new-2.jpg'] }],
    })));

    assertEquals(stub.db.dogs[0].photo_paths, ['new-1.jpg', 'new-2.jpg']);
    assertEquals(stub.db.stayDogs[0].photo_paths, ['original.jpg']); // first stay's own snapshot is untouched
    assertEquals(stub.db.stayDogs[1].photo_paths, ['new-1.jpg', 'new-2.jpg']);
  } finally {
    stub.restore();
  }
});

Deno.test('a dog with no photos at all gets an empty photo_paths array, not undefined or null', async () => {
  const stub = stubSupabase();
  try {
    await handleRequest(postRequest(validBooking({ dogs: [{ name: 'Rex', breed: 'Labrador' }] })));
    assertEquals(stub.db.dogs[0].photo_paths, undefined); // never set on insert - column default ([]) applies
    assertEquals(stub.db.stayDogs[0].photo_paths, []);
  } finally {
    stub.restore();
  }
});

Deno.test('a new dog for an existing owner is added without touching their other dogs', async () => {
  const stub = stubSupabase();
  try {
    await handleRequest(postRequest(validBooking({ dogs: [{ name: 'Rex', breed: 'Labrador' }] })));
    await handleRequest(postRequest(validBooking({ dogs: [{ name: 'Fido', breed: 'Poodle' }] })));

    assertEquals(stub.db.owners.length, 1);
    assertEquals(stub.db.dogs.length, 2);
    assertEquals(stub.db.dogs.find((d) => d.name === 'Rex')?.breed, 'Labrador');
  } finally {
    stub.restore();
  }
});

// ── Client portal phase 3: date changes (Oct 30, 2026) ──────────────────────

const { sha256Hex } = await import('../_shared/portalSession.ts');
const PORTAL_TOKEN = 'e'.repeat(64);

async function withDateChangeSetup(stub: ReturnType<typeof stubSupabase>, originalStatus = 'approved', originalExtra: Record<string, unknown> = {}) {
  stub.db.owners.push({ id: 'owner-9', phone: '4155550100', name: 'Kim Miller' });
  stub.db.portalSessions.push({ token_hash: await sha256Hex(PORTAL_TOKEN), owner_id: 'owner-9', expires_at: new Date(Date.now() + 86400000).toISOString() });
  stub.db.stays.push({ id: 'stay-original', owner_id: 'owner-9', approval_status: originalStatus, ...originalExtra });
}

Deno.test('a date change from My Stays is saved as a new pending request pointing at the stay it replaces', async () => {
  const stub = stubSupabase();
  try {
    await withDateChangeSetup(stub);
    const res = await handleRequest(postRequest(validBooking({ portalToken: PORTAL_TOKEN, replacesStayId: 'stay-original' })));
    assertEquals(res.status, 200);
    const inserted = stub.db.stays.find((s) => s.id !== 'stay-original')!;
    assertEquals(inserted.replaces_stay_id, 'stay-original');
    assertEquals(inserted.approval_status, 'pending');
    // The original is untouched until admin approves the change.
    assertEquals(stub.db.stays.find((s) => s.id === 'stay-original')!.approval_status, 'approved');
  } finally {
    stub.restore();
  }
});

Deno.test('a date change is refused, writing nothing, without a valid login, for a different phone, for a stay that is not open, or for a pending change', async () => {
  for (const [label, overrides, status, extra] of [
    ['no login', { replacesStayId: 'stay-original' }, 'approved'],
    ['bad token', { portalToken: 'nope', replacesStayId: 'stay-original' }, 'approved'],
    ['other phone', { portalToken: PORTAL_TOKEN, replacesStayId: 'stay-original', owner: { name: 'Kim Miller', phone: '4155550111', email: 'kim@test.com' } }, 'approved'],
    ['unknown stay', { portalToken: PORTAL_TOKEN, replacesStayId: 'stay-someone-elses' }, 'approved'],
    ['cancelled stay', { portalToken: PORTAL_TOKEN, replacesStayId: 'stay-original' }, 'cancelled'],
    ['pending change', { portalToken: PORTAL_TOKEN, replacesStayId: 'stay-original' }, 'pending', { replaces_stay_id: 'stay-older' }],
  ] as [string, Record<string, unknown>, string, Record<string, unknown>?][]) {
    const stub = stubSupabase();
    try {
      await withDateChangeSetup(stub, status, extra);
      const res = await handleRequest(postRequest(validBooking(overrides)));
      assert(res.status === 400 || res.status === 401, `${label}: got ${res.status}`);
      assertEquals(stub.db.stays.length, 1, label);
      assertEquals(stub.calls.filter((c) => c.method !== 'GET').length, 0, label);
    } finally {
      stub.restore();
    }
  }
});

// Intake screening score (Dec 26, 2026): worked out at submission, saved
// with the stay's dog snapshot, never sent back to the owner's browser.
const SCORED_DOG = {
  name: 'Bruno', breed: 'Mastiff', dob: '2020-01-01', spayNeuter: 'yes',
  aggressionHistory: 'no', healthConcerns: 'yes', healthDetail: 'Hips', behaviors: 'None',
  recall: 'yes', recallDetail: 'Good', eatsExtras: 'yes', feedingDetail: 'Chicken + fish oil',
  hikeMiles: '3', weightLbs: '95', medicationCount: '1', houseTrained: 'yes', freshFoodCount: '1', topperCount: '1',
};

Deno.test('intake score: saved on the stay snapshot with its answers, not returned to the browser', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest(validBooking({ dogs: [SCORED_DOG] })));
    assertEquals(res.status, 200);
    const sd = stub.db.stayDogs[0];
    assertEquals(sd.intake_score, 50);
    assertEquals((sd.intake_breakdown as unknown[]).length, 6);
    assertEquals([sd.hike_miles, sd.weight_lbs, sd.medication_count, sd.house_trained, sd.fresh_food_count, sd.topper_count], [3, 95, 1, 'yes', 1, 1]);
    // The dog's own profile gets the answers but no score.
    assertEquals(stub.db.dogs[0].weight_lbs, 95);
    assertEquals('intake_score' in stub.db.dogs[0], false);
    assertEquals(JSON.stringify(await res.json()).includes('intake'), false);
  } finally {
    stub.restore();
  }
});

Deno.test('intake score: an older booking page without the new answers saves "Not scored" (null)', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest(validBooking()));
    assertEquals(res.status, 200);
    assertEquals(stub.db.stayDogs[0].intake_score, null);
    assertEquals(stub.db.stayDogs[0].intake_breakdown, null);
  } finally {
    stub.restore();
  }
});

Deno.test('intake score: a nonsense answer is refused', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest(validBooking({ dogs: [{ ...SCORED_DOG, weightLbs: '-5', medicationCount: '1.5' }] })));
    assertEquals(res.status, 400);
    const data = await res.json();
    assert(data.error.includes('dogs[0].weightLbs'));
    assert(data.error.includes('dogs[0].medicationCount'));
  } finally {
    stub.restore();
  }
});
