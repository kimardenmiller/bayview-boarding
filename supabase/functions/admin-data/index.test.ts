import { assertEquals } from 'https://deno.land/std@0.168.0/testing/asserts.ts';

const ADMIN_PASSWORD = 'test-admin-password';
Deno.env.set('ADMIN_PASSWORD', ADMIN_PASSWORD);
Deno.env.set('SUPABASE_URL', 'https://example.supabase.co');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
Deno.env.set('GOOGLE_CALENDAR_CLIENT_ID', 'test-google-client-id');
Deno.env.set('GOOGLE_CALENDAR_CLIENT_SECRET', 'test-google-client-secret');
Deno.env.set('GOOGLE_CALENDAR_REFRESH_TOKEN', 'test-google-refresh-token');
Deno.env.set('GOOGLE_CALENDAR_ID', 'test-calendar-id@group.calendar.google.com');

const { handleRequest, cleanExtraCharges } = await import('./index.ts');

// Fixture shaped like PostgREST's actual embed response for
// dogs -> owner:owners(...) and dogs -> stay_dogs(..., stay:stays(...)) -
// deliberately out of chronological order, to verify handleRequest sorts
// each dog's stays newest-first rather than trusting insertion order.
// The two stay_dogs rows carry different aggression_history snapshots
// (the profile has since been updated between the two stays) to verify
// the per-stay historical snapshot survives distinct from the current
// dog-level profile.
const DOGS_FIXTURE = [
  {
    id: 'dog-1', name: 'Rex', breed: 'Labrador', dob: '2020-01-01', spay_neuter: 'yes',
    aggression_history: 'yes', aggression_detail: 'Growls at the mail carrier', health_concerns: 'no', health_detail: null,
    owner: { name: 'Kim Miller', phone: '4155550100', email: 'kim@test.com' },
    stay_dogs: [
      {
        name: 'Rex', breed: 'Labrador', dob: '2020-01-01', spay_neuter: 'yes',
        aggression_history: 'no', aggression_detail: null, health_concerns: 'no', health_detail: null,
        stay: { id: 'stay-1', check_in: '2026-08-01', check_out: '2026-08-03', drop_time: '09:00:00', pickup_time: '09:00:00', notes: '', estimated_cost: 210, number_of_dogs: 1, submitted_at: '2026-07-01T00:00:00Z' },
      },
      {
        name: 'Rex', breed: 'Labrador', dob: '2020-01-01', spay_neuter: 'yes',
        aggression_history: 'yes', aggression_detail: 'Growls at the mail carrier', health_concerns: 'no', health_detail: null,
        stay: { id: 'stay-2', check_in: '2026-10-01', check_out: '2026-10-03', drop_time: '09:00:00', pickup_time: '09:00:00', notes: '', estimated_cost: 210, number_of_dogs: 1, submitted_at: '2026-09-01T00:00:00Z' },
      },
    ],
  },
];

// The row syncStayCalendarEvent's own .single() select reads - a
// separate, minimal fixture from DOGS_FIXTURE above (which shapes the
// *response* of the admin dog listing, not this internal lookup).
// null means "not found" (a 406, matching real PostgREST .single()
// behavior on 0 rows) - not used by default, only by tests that need it.
const DEFAULT_STAY_ROW = {
  calendar_allday_event_id: null,
  calendar_dropoff_event_id: null,
  calendar_pickup_event_id: null,
  check_in: '2026-10-01', check_out: '2026-10-03', drop_time: '09:00:00', pickup_time: '17:00:00',
  stay_dogs: [{ name: 'Rex', dogs: { owner: { name: 'Kim Miller', phone: '4155550100' } } }],
};

function stubSupabase(opts: {
  dogs?: unknown[]; totalStays?: number;
  stayRow?: Record<string, unknown> | null;
  dueStays?: { id: string }[];
  googleTokenStatus?: number; googleEventStatus?: number;
  googleEventPatchStatus?: number;
  // Per-id rows for lookups that need a stay other than stayRow (a date
  // change's original - Oct 30, 2026); the status filter on a PATCH is
  // honored against these too.
  staysById?: Record<string, Record<string, unknown>>;
  // Answers any other table/request first (daycare's owners/settings/
  // inserts - Dec 9, 2026); return undefined to fall through.
  handle?: (method: string, table: string, url: URL, body: unknown) => Response | undefined;
} = {}) {
  const dogs = opts.dogs ?? DOGS_FIXTURE;
  const totalStays = opts.totalStays ?? 2;
  const stayRow = opts.stayRow !== undefined ? opts.stayRow : DEFAULT_STAY_ROW;
  const dueStays = opts.dueStays ?? [];
  const calls: { method: string; table: string; body?: unknown; search?: string }[] = [];

  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = (init?.method || 'GET').toUpperCase();

    // Google's OAuth token endpoint - a URL-encoded form body, not JSON,
    // so this has to be handled before the generic JSON.parse below.
    if (url.hostname === 'oauth2.googleapis.com') {
      const params = new URLSearchParams(String(init?.body ?? ''));
      calls.push({ method, table: 'google-token', body: Object.fromEntries(params), search: url.search });
      if (opts.googleTokenStatus && opts.googleTokenStatus !== 200) {
        return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: opts.googleTokenStatus });
      }
      return new Response(JSON.stringify({ access_token: 'fake-access-token', expires_in: 3599 }), { status: 200 });
    }
    // Google Calendar's events endpoint (create: POST .../events, update:
    // PATCH .../events/{id}).
    if (url.hostname === 'www.googleapis.com' && url.pathname.includes('/calendar/v3/calendars/')) {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, table: 'google-calendar-event', body, search: url.pathname });
      // A dedicated status for PATCH (update) calls specifically, so a
      // test can simulate "this event was deleted directly in Google
      // Calendar" (404/410 on PATCH) while POST (create) still succeeds
      // normally, distinct from googleEventStatus which affects both.
      if (method === 'PATCH' && opts.googleEventPatchStatus && opts.googleEventPatchStatus !== 200) {
        return new Response(JSON.stringify({ error: { message: 'gone' } }), { status: opts.googleEventPatchStatus });
      }
      if (opts.googleEventStatus && opts.googleEventStatus !== 200) {
        return new Response(JSON.stringify({ error: { message: 'boom' } }), { status: opts.googleEventStatus });
      }
      return new Response(JSON.stringify({ id: 'fake-event-id' }), { status: 200 });
    }

    if (url.pathname.startsWith('/storage/v1/object/sign/')) {
      const body = init?.body ? JSON.parse(String(init.body)) : { paths: [] };
      calls.push({ method, table: 'storage-sign', body, search: url.search });
      // storage-js's client prepends "{SUPABASE_URL}/storage/v1" itself -
      // the raw REST response's signedURL only has the path after that.
      const signed = (body.paths as string[]).map((path) => ({
        path, signedURL: `/object/sign/dog-photos/${path}?token=fake`, error: null,
      }));
      return new Response(JSON.stringify(signed), { status: 200 });
    }

    const table = url.pathname.split('/').pop()!;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, table, body, search: url.search });
    if (opts.handle) {
      const handled = opts.handle(method, table, url, body);
      if (handled) return handled;
    }

    if (table === 'dogs' && method === 'GET') {
      return new Response(JSON.stringify(dogs), { status: 200 });
    }
    if (table === 'stays' && method === 'HEAD') {
      return new Response(null, { status: 200, headers: { 'content-range': `0-0/${totalStays}` } });
    }
    // backfillCalendarEvents' own list query - distinguished from
    // syncStayCalendarEvent's single-row lookup below by its filters:
    // this one has no `id` param (it's not looking up one specific
    // stay) but does have `approval_status`.
    if (table === 'stays' && method === 'GET' && url.searchParams.has('approval_status') && !url.searchParams.has('id')) {
      return new Response(JSON.stringify(dueStays), { status: 200 });
    }
    // syncStayCalendarEvent's own .single() lookup - real PostgREST
    // returns the object directly (not array-wrapped) for .single(), or
    // a 406 if no row matches.
    // An `id=in.(a,b)` filter (billStatement/markPaid for a statement,
    // Dec 9, 2026): returns/patches every matching staysById row.
    const idParam = url.searchParams.get('id') ?? '';
    if (table === 'stays' && idParam.startsWith('in.(') && opts.staysById) {
      const ids = idParam.slice(4, -1).split(',');
      const rows = ids.map((id) => opts.staysById![id]).filter(Boolean);
      if (method === 'GET') return new Response(JSON.stringify(rows), { status: 200 });
      if (method === 'PATCH') {
        const onlyUnbilled = url.searchParams.get('billed_at') === 'is.null';
        const patched = rows.filter((r) => !onlyUnbilled || !r.billed_at);
        for (const r of patched) Object.assign(r, body);
        return new Response(JSON.stringify(patched.map((r) => ({ id: r.id }))), { status: 200 });
      }
    }
    const byId = opts.staysById?.[url.searchParams.get('id')?.replace('eq.', '') ?? ''];
    if (table === 'stays' && method === 'GET' && byId) {
      return new Response(JSON.stringify(byId), { status: 200 });
    }
    if (table === 'stays' && method === 'PATCH' && byId) {
      const statusFilter = url.searchParams.get('approval_status');
      const allowed = statusFilter?.startsWith('in.(') ? statusFilter.slice(4, -1).split(',') : null;
      if (allowed && !allowed.includes(String(byId.approval_status))) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      Object.assign(byId, body);
      return new Response(JSON.stringify([{ id: byId.id }]), { status: 200 });
    }
    if (table === 'stays' && method === 'GET') {
      if (stayRow === null) return new Response(JSON.stringify({ message: 'not found' }), { status: 406 });
      return new Response(JSON.stringify(stayRow), { status: 200 });
    }
    if (table === 'stays' && method === 'PATCH') {
      return new Response(JSON.stringify([{ id: url.searchParams.get('id')?.replace('eq.', ''), ...body }]), { status: 200 });
    }
    throw new Error(`stubSupabase: unhandled request ${method} ${url.pathname}`);
  }) as typeof fetch;

  return { calls, restore: () => { globalThis.fetch = original; } };
}

function postRequest(body: unknown): Request {
  return new Request('https://example.supabase.co/functions/v1/admin-data', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

Deno.test('rejects an incorrect password without querying the database', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({ password: 'wrong' }));
    assertEquals(res.status, 401);
    assertEquals(stub.calls.length, 0);
  } finally {
    stub.restore();
  }
});

Deno.test('returns dogs (each with owner + stay history) and the total stays count', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD }));
    assertEquals(res.status, 200);
    const data = await res.json();

    assertEquals(data.totalStays, 2);
    assertEquals(data.dogs.length, 1);
    assertEquals(data.dogs[0].name, 'Rex');
    assertEquals(data.dogs[0].owner.name, 'Kim Miller');
    assertEquals(data.dogs[0].owner.phone, '4155550100');
  } finally {
    stub.restore();
  }
});

Deno.test('flattens stay_dogs into a plain stays array, sorted newest check-in first', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD }));
    const data = await res.json();

    const stays = data.dogs[0].stays;
    assertEquals(stays.length, 2);
    assertEquals(stays[0].check_in, '2026-10-01'); // newest first, despite fixture order
    assertEquals(stays[1].check_in, '2026-08-01');
    assertEquals(data.dogs[0].stay_dogs, undefined); // join rows should not leak through
  } finally {
    stub.restore();
  }
});

Deno.test('each stay keeps its own frozen aggression snapshot, distinct from the dog\'s current profile', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD }));
    const data = await res.json();
    const dog = data.dogs[0];
    const stays = dog.stays;

    // Current profile (top-level) reflects the latest answer.
    assertEquals(dog.aggression_history, 'yes');

    // But each stay shows exactly what was declared/signed at the time.
    const older = stays.find((s: { check_in: string }) => s.check_in === '2026-08-01');
    const newer = stays.find((s: { check_in: string }) => s.check_in === '2026-10-01');
    assertEquals(older.aggression_history, 'no');
    assertEquals(newer.aggression_history, 'yes');
    assertEquals(newer.aggression_detail, 'Growls at the mail carrier');
  } finally {
    stub.restore();
  }
});

Deno.test('a dog with no stays gets an empty stays array, not an error', async () => {
  const stub = stubSupabase({
    dogs: [{ ...DOGS_FIXTURE[0], stay_dogs: [] }],
  });
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD }));
    const data = await res.json();
    assertEquals(data.dogs[0].stays, []);
  } finally {
    stub.restore();
  }
});

Deno.test('a stay with multiple photo_paths gets signed photoUrls, in order (the "dog-photos" bucket is private, Sept 21-22, 2026)', async () => {
  const dogs = [{
    ...DOGS_FIXTURE[0],
    stay_dogs: [
      { ...DOGS_FIXTURE[0].stay_dogs[0], photo_paths: ['photo-abc.jpg', 'photo-def.jpg'] },
      { ...DOGS_FIXTURE[0].stay_dogs[1], photo_paths: [] },
    ],
  }];
  const stub = stubSupabase({ dogs });
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD }));
    const data = await res.json();
    const stays = data.dogs[0].stays;
    const withPhotos = stays.find((s: { id: string }) => s.id === 'stay-1');
    const withoutPhotos = stays.find((s: { id: string }) => s.id === 'stay-2');

    assertEquals(withPhotos.photoUrls, [
      'https://example.supabase.co/storage/v1/object/sign/dog-photos/photo-abc.jpg?token=fake',
      'https://example.supabase.co/storage/v1/object/sign/dog-photos/photo-def.jpg?token=fake',
    ]);
    assertEquals(withoutPhotos.photoUrls, []);

    const signCall = stub.calls.find((c) => c.table === 'storage-sign');
    assertEquals((signCall?.body as { paths: string[] }).paths, ['photo-abc.jpg', 'photo-def.jpg']);
  } finally {
    stub.restore();
  }
});

Deno.test('never calls the Storage sign endpoint when nothing has a photo', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD }));
    const data = await res.json();
    assertEquals(data.dogs[0].stays[0].photoUrls, []);
    assertEquals(stub.calls.some((c) => c.table === 'storage-sign'), false);
  } finally {
    stub.restore();
  }
});

Deno.test('billStay: requires stayId', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'billStay' }));
    assertEquals(res.status, 400);
  } finally {
    stub.restore();
  }
});

Deno.test('billStay: patches only the fields given, plus billed_at, then returns the refreshed dog list', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({
      password: ADMIN_PASSWORD, action: 'billStay', stayId: 'stay-2',
      checkOut: '2026-10-04', pickupTime: '11:00:00', estimatedCost: 250,
    }));
    assertEquals(res.status, 200);
    const data = await res.json();
    assertEquals(data.dogs.length, 1); // still returns the normal dogs+totalStays shape

    const patchCall = stub.calls.find((c) => c.table === 'stays' && c.method === 'PATCH')!;
    assertEquals(patchCall.search, '?id=eq.stay-2');
    const body = patchCall.body as Record<string, unknown>;
    assertEquals(body.check_out, '2026-10-04');
    assertEquals(body.pickup_time, '11:00:00');
    assertEquals(body.estimated_cost, 250);
    assertEquals(typeof body.billed_at, 'string');
    assertEquals('check_in' in body, false); // not sent, not touched
  } finally {
    stub.restore();
  }
});

Deno.test('billStay: marks billed_at even with no date/cost corrections', async () => {
  const stub = stubSupabase();
  try {
    await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'billStay', stayId: 'stay-2' }));
    const patchCall = stub.calls.find((c) => c.table === 'stays' && c.method === 'PATCH')!;
    const body = patchCall.body as Record<string, unknown>;
    assertEquals(Object.keys(body), ['billed_at']);
  } finally {
    stub.restore();
  }
});

Deno.test('editStay: requires stayId', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'editStay' }));
    assertEquals(res.status, 400);
  } finally {
    stub.restore();
  }
});

Deno.test('editStay: patches only the fields given, and never touches billed_at or approval_status (Sept 24, 2026)', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({
      password: ADMIN_PASSWORD, action: 'editStay', stayId: 'stay-2',
      checkOut: '2026-10-04', pickupTime: '11:00:00', estimatedCost: 250,
    }));
    assertEquals(res.status, 200);
    const data = await res.json();
    assertEquals(data.dogs.length, 1); // still returns the normal dogs+totalStays shape

    const patchCall = stub.calls.find((c) => c.table === 'stays' && c.method === 'PATCH')!;
    assertEquals(patchCall.search, '?id=eq.stay-2');
    const body = patchCall.body as Record<string, unknown>;
    assertEquals(body.check_out, '2026-10-04');
    assertEquals(body.pickup_time, '11:00:00');
    assertEquals(body.estimated_cost, 250);
    assertEquals('check_in' in body, false); // not sent, not touched
    assertEquals('billed_at' in body, false);
    assertEquals('approval_status' in body, false);
  } finally {
    stub.restore();
  }
});

Deno.test('editStay: with no fields given, patches nothing at all', async () => {
  const stub = stubSupabase();
  try {
    await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'editStay', stayId: 'stay-2' }));
    const patchCall = stub.calls.find((c) => c.table === 'stays' && c.method === 'PATCH')!;
    const body = patchCall.body as Record<string, unknown>;
    assertEquals(Object.keys(body), []);
  } finally {
    stub.restore();
  }
});

Deno.test('approveStay: requires stayId', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'approveStay' }));
    assertEquals(res.status, 400);
  } finally {
    stub.restore();
  }
});

Deno.test('approveStay: sets approval_status approved and stamps approved_at', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'approveStay', stayId: 'stay-2' }));
    assertEquals(res.status, 200);
    const patchCall = stub.calls.find((c) => c.table === 'stays' && c.method === 'PATCH')!;
    assertEquals(patchCall.search, '?id=eq.stay-2');
    const body = patchCall.body as Record<string, unknown>;
    assertEquals(body.approval_status, 'approved');
    assertEquals(typeof body.approved_at, 'string');
  } finally {
    stub.restore();
  }
});

Deno.test('approveStay: creates 3 Google Calendar events (all-day + drop-off + pickup) and saves their ids (Sept 25, 2026, on request)', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'approveStay', stayId: 'stay-2' }));
    assertEquals(res.status, 200);

    const tokenCall = stub.calls.find((c) => c.table === 'google-token')!;
    assertEquals((tokenCall.body as Record<string, unknown>).refresh_token, 'test-google-refresh-token');
    assertEquals((tokenCall.body as Record<string, unknown>).grant_type, 'refresh_token');

    const eventCalls = stub.calls.filter((c) => c.table === 'google-calendar-event' && c.method === 'POST');
    assertEquals(eventCalls.length, 3);

    const allDay = eventCalls.find((c) => (c.body as Record<string, unknown>).summary === 'Rex — Bayview Boarding')!;
    const dropoff = eventCalls.find((c) => (c.body as Record<string, unknown>).summary === 'Rex — Drop-off')!;
    const pickup = eventCalls.find((c) => (c.body as Record<string, unknown>).summary === 'Rex — Pickup')!;
    assertEquals((allDay.body as Record<string, unknown>).description, 'Owner: Kim Miller (4155550100)');
    // Sept 26, 2026, confirmed live: deleting an event through the
    // Google Calendar UI just sets status "cancelled" without purging
    // it - a PATCH that never mentions status leaves it cancelled (so
    // invisible) even though the request itself succeeds with no
    // error. Every event body pins status "confirmed" so a sync always
    // un-cancels it, not just on first create.
    assertEquals((allDay.body as Record<string, unknown>).status, 'confirmed');
    assertEquals((dropoff.body as Record<string, unknown>).status, 'confirmed');
    assertEquals((pickup.body as Record<string, unknown>).status, 'confirmed');
    const allDayStart = (allDay.body as { start: { date: string; dateTime: unknown; timeZone: unknown } }).start;
    const allDayEnd = (allDay.body as { end: { date: string; dateTime: unknown; timeZone: unknown } }).end;
    assertEquals(allDayStart.date, '2026-10-01');
    // check_out's day is exclusive on an all-day event - one day past
    // check_out (10-04, not 10-03) or the pickup day wouldn't show as occupied.
    assertEquals(allDayEnd.date, '2026-10-04');
    // Explicitly null, not just absent (Sept 26, 2026, confirmed live) -
    // Google Calendar's PATCH merges into the existing start/end object
    // rather than replacing it, so converting a stay's old timed event
    // to all-day needs these nulled to actually clear them, or Google
    // rejects the result as "Invalid start time" (both date AND dateTime
    // set at once).
    assertEquals(allDayStart.dateTime, null);
    assertEquals(allDayStart.timeZone, null);
    assertEquals(allDayEnd.dateTime, null);
    assertEquals(allDayEnd.timeZone, null);

    const dropoffStart = (dropoff.body as { start: { dateTime: string; date: unknown } }).start;
    const dropoffEnd = (dropoff.body as { end: { dateTime: string; date: unknown } }).end;
    assertEquals(dropoffStart.dateTime, '2026-10-01T09:00:00');
    assertEquals(dropoffEnd.dateTime, '2026-10-01T09:30:00');
    assertEquals(dropoffStart.date, null);
    assertEquals(dropoffEnd.date, null);

    const pickupStart = (pickup.body as { start: { dateTime: string; date: unknown } }).start;
    const pickupEnd = (pickup.body as { end: { dateTime: string; date: unknown } }).end;
    assertEquals(pickupStart.dateTime, '2026-10-03T17:00:00');
    assertEquals(pickupEnd.dateTime, '2026-10-03T17:30:00');
    assertEquals(pickupStart.date, null);
    assertEquals(pickupEnd.date, null);

    // All 3 event ids came back from the (stubbed) Google API and got
    // saved on the stay in one follow-up patch.
    const patchCalls = stub.calls.filter((c) => c.table === 'stays' && c.method === 'PATCH');
    assertEquals(patchCalls.length, 2); // the approval patch, then this one
    const calendarPatch = patchCalls.find((c) => (c.body as Record<string, unknown>).calendar_allday_event_id)!;
    const patchBody = calendarPatch.body as Record<string, unknown>;
    assertEquals(patchBody.calendar_allday_event_id, 'fake-event-id');
    assertEquals(patchBody.calendar_dropoff_event_id, 'fake-event-id');
    assertEquals(patchBody.calendar_pickup_event_id, 'fake-event-id');
  } finally {
    stub.restore();
  }
});

Deno.test('approveStay: still succeeds even when Google Calendar is unreachable (best-effort, Sept 25, 2026)', async () => {
  const stub = stubSupabase({ googleTokenStatus: 500 });
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'approveStay', stayId: 'stay-2' }));
    assertEquals(res.status, 200); // approving the stay itself never fails because of this
    const data = await res.json();
    assertEquals(data.dogs.length, 1);

    // The approval patch happened; no second patch, since there's no
    // event id to save when creation failed.
    const patchCalls = stub.calls.filter((c) => c.table === 'stays' && c.method === 'PATCH');
    assertEquals(patchCalls.length, 1);
    assertEquals((patchCalls[0].body as Record<string, unknown>).approval_status, 'approved');
  } finally {
    stub.restore();
  }
});

Deno.test('billStay: updates all 3 existing calendar events when dates/times change (Sept 25, 2026)', async () => {
  const stub = stubSupabase({
    stayRow: {
      ...DEFAULT_STAY_ROW,
      calendar_allday_event_id: 'existing-allday-id',
      calendar_dropoff_event_id: 'existing-dropoff-id',
      calendar_pickup_event_id: 'existing-pickup-id',
    },
  });
  try {
    await handleRequest(postRequest({
      password: ADMIN_PASSWORD, action: 'billStay', stayId: 'stay-2', checkOut: '2026-10-04',
    }));
    const eventCalls = stub.calls.filter((c) => c.table === 'google-calendar-event' && c.method === 'PATCH');
    assertEquals(eventCalls.length, 3);
    assertEquals(eventCalls.some((c) => c.search?.endsWith('/existing-allday-id')), true);
    assertEquals(eventCalls.some((c) => c.search?.endsWith('/existing-dropoff-id')), true);
    assertEquals(eventCalls.some((c) => c.search?.endsWith('/existing-pickup-id')), true);
  } finally {
    stub.restore();
  }
});

Deno.test('billStay: recreates an event that was deleted directly in Google Calendar (404 on PATCH), and saves the new id (Sept 26, 2026)', async () => {
  const stub = stubSupabase({
    stayRow: {
      ...DEFAULT_STAY_ROW,
      calendar_allday_event_id: 'deleted-allday-id',
      calendar_dropoff_event_id: 'existing-dropoff-id',
      calendar_pickup_event_id: 'existing-pickup-id',
    },
    googleEventPatchStatus: 404,
  });
  try {
    await handleRequest(postRequest({
      password: ADMIN_PASSWORD, action: 'billStay', stayId: 'stay-2', checkOut: '2026-10-04',
    }));
    // All 3 PATCHes were attempted (each 404s here); only the all-day
    // one gets a follow-up create, since only its id was "deleted".
    const patches = stub.calls.filter((c) => c.table === 'google-calendar-event' && c.method === 'PATCH');
    assertEquals(patches.length, 3);
    const created = stub.calls.filter((c) => c.table === 'google-calendar-event' && c.method === 'POST');
    assertEquals(created.length, 3); // this stub 404s every PATCH, so all 3 get recreated

    const patchCalls = stub.calls.filter((c) => c.table === 'stays' && c.method === 'PATCH');
    const savedIds = patchCalls.find((c) => (c.body as Record<string, unknown>).calendar_allday_event_id)!;
    const body = savedIds.body as Record<string, unknown>;
    assertEquals(body.calendar_allday_event_id, 'fake-event-id');
    assertEquals(body.calendar_dropoff_event_id, 'fake-event-id');
    assertEquals(body.calendar_pickup_event_id, 'fake-event-id');
  } finally {
    stub.restore();
  }
});

Deno.test('billStay: still succeeds even when Google Calendar is unreachable (best-effort) - a PATCH failure is not treated as "deleted"', async () => {
  const stub = stubSupabase({
    stayRow: { ...DEFAULT_STAY_ROW, calendar_allday_event_id: 'existing-allday-id' },
    googleTokenStatus: 500,
  });
  try {
    const res = await handleRequest(postRequest({
      password: ADMIN_PASSWORD, action: 'billStay', stayId: 'stay-2', checkOut: '2026-10-04',
    }));
    assertEquals(res.status, 200);
    // A total outage (can't even get an access token) is NOT the same
    // as a confirmed 404/410 "this event is gone" - never falls back to
    // creating a duplicate just because Google is unreachable.
    assertEquals(stub.calls.some((c) => c.table === 'google-calendar-event' && c.method === 'POST'), false);
  } finally {
    stub.restore();
  }
});

Deno.test('billStay: never touches the calendar when only the cost changes, not dates/times', async () => {
  const stub = stubSupabase({ stayRow: { ...DEFAULT_STAY_ROW, calendar_allday_event_id: 'existing-event-id' } });
  try {
    await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'billStay', stayId: 'stay-2', estimatedCost: 300 }));
    assertEquals(stub.calls.some((c) => c.table === 'google-token' || c.table === 'google-calendar-event'), false);
  } finally {
    stub.restore();
  }
});

// Suggested by Estee via Submit Idea (Oct 18, 2026) - the admin panel now
// saves an approved stay's corrected times through editStay (no bill
// sent), so this is the path that has to keep the calendar in step.
Deno.test('editStay: a pickup-time-only change on an approved, fully-synced stay updates all 3 existing events in place (Oct 20, 2026)', async () => {
  const stub = stubSupabase({
    stayRow: {
      ...DEFAULT_STAY_ROW,
      calendar_allday_event_id: 'existing-allday-id',
      calendar_dropoff_event_id: 'existing-dropoff-id',
      calendar_pickup_event_id: 'existing-pickup-id',
    },
  });
  try {
    const res = await handleRequest(postRequest({
      password: ADMIN_PASSWORD, action: 'editStay', stayId: 'stay-2', pickupTime: '15:30',
    }));
    assertEquals(res.status, 200);
    const patches = stub.calls.filter((c) => c.table === 'google-calendar-event' && c.method === 'PATCH');
    assertEquals(patches.length, 3);
    assertEquals(patches.some((c) => c.search?.endsWith('/existing-pickup-id')), true);
    assertEquals(stub.calls.some((c) => c.table === 'google-calendar-event' && c.method === 'POST'), false);
  } finally {
    stub.restore();
  }
});

Deno.test('editStay: a still-pending stay with no calendar events yet is left alone, even if dates change', async () => {
  const stub = stubSupabase({ stayRow: DEFAULT_STAY_ROW }); // all 3 event ids: null
  try {
    await handleRequest(postRequest({
      password: ADMIN_PASSWORD, action: 'editStay', stayId: 'stay-2', checkOut: '2026-10-04',
    }));
    // Looked the stay up (to check for event ids) but never created any -
    // editStay/billStay only ever update an existing event, never create.
    assertEquals(stub.calls.some((c) => c.table === 'google-calendar-event'), false);
  } finally {
    stub.restore();
  }
});

Deno.test('editStay: creates only the missing event(s) for a stay that already has some but not all 3 (Sept 25, 2026)', async () => {
  const stub = stubSupabase({
    stayRow: { ...DEFAULT_STAY_ROW, calendar_allday_event_id: 'existing-allday-id' },
  });
  try {
    // editStay never creates (createIfMissing: false), so with only the
    // all-day event pre-existing, only that one gets touched - the
    // still-missing drop-off/pickup events are left for backfillCalendarEvents
    // (createIfMissing: true) to fill in, not silently created here.
    await handleRequest(postRequest({
      password: ADMIN_PASSWORD, action: 'editStay', stayId: 'stay-2', checkOut: '2026-10-04',
    }));
    const eventCalls = stub.calls.filter((c) => c.table === 'google-calendar-event');
    assertEquals(eventCalls.length, 1);
    assertEquals(eventCalls[0].method, 'PATCH');
    assertEquals(eventCalls[0].search?.endsWith('/existing-allday-id'), true);
  } finally {
    stub.restore();
  }
});

Deno.test('backfillCalendarEvents: creates all 3 events for every due stay and reports the count (Sept 25, 2026)', async () => {
  const stub = stubSupabase({ dueStays: [{ id: 'stay-2' }, { id: 'stay-3' }] });
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'backfillCalendarEvents' }));
    assertEquals(res.status, 200);
    const data = await res.json();
    assertEquals(data.backfilledCount, 2);

    // Deliberately NOT scoped to "missing an event id" (Sept 26, 2026) -
    // a stay can have all 3 ids on file and still need fixing (a stale
    // all-day id from before the drop-off/pickup split, or a deleted-
    // in-Google-Calendar event) - just every approved, not-yet-over stay.
    const listCall = stub.calls.find((c) => c.table === 'stays' && c.method === 'GET' && c.search?.includes('approval_status'));
    assertEquals(listCall!.search!.includes('approval_status=eq.approved'), true);
    assertEquals(listCall!.search!.includes('check_out=gte.'), true);
    assertEquals(listCall!.search!.includes('is.null'), false);

    // 3 calendar events created per due stay (all 3 ids start null on
    // the stubbed stay row) - 2 stays x 3 events.
    const eventCalls = stub.calls.filter((c) => c.table === 'google-calendar-event' && c.method === 'POST');
    assertEquals(eventCalls.length, 6);
  } finally {
    stub.restore();
  }
});

Deno.test('backfillCalendarEvents: only creates the missing piece(s) for a stay that already has some events, and still counts it', async () => {
  const stub = stubSupabase({
    dueStays: [{ id: 'stay-2' }],
    stayRow: { ...DEFAULT_STAY_ROW, calendar_allday_event_id: 'existing-allday-id' },
  });
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'backfillCalendarEvents' }));
    const data = await res.json();
    assertEquals(data.backfilledCount, 1); // 2 new events created for this 1 stay

    // The existing all-day event gets updated (not recreated); only the
    // 2 still-missing events (drop-off, pickup) get created.
    const patchToAllday = stub.calls.filter((c) => c.table === 'google-calendar-event' && c.method === 'PATCH');
    assertEquals(patchToAllday.length, 1);
    assertEquals(patchToAllday[0].search?.endsWith('/existing-allday-id'), true);
    const created = stub.calls.filter((c) => c.table === 'google-calendar-event' && c.method === 'POST');
    assertEquals(created.length, 2);
  } finally {
    stub.restore();
  }
});

Deno.test('backfillCalendarEvents: a stay whose events are already all correct is checked but not counted', async () => {
  const stub = stubSupabase({
    dueStays: [{ id: 'stay-2' }],
    stayRow: {
      ...DEFAULT_STAY_ROW,
      calendar_allday_event_id: 'existing-allday-id',
      calendar_dropoff_event_id: 'existing-dropoff-id',
      calendar_pickup_event_id: 'existing-pickup-id',
    },
  });
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'backfillCalendarEvents' }));
    const data = await res.json();
    assertEquals(data.backfilledCount, 0); // nothing created/recreated - all 3 already existed
    // Still PATCHed all 3 (a no-op resync, keeps them in sync with the
    // current dates/times) - just doesn't count as "fixed" since nothing
    // was missing or dead.
    const patches = stub.calls.filter((c) => c.table === 'google-calendar-event' && c.method === 'PATCH');
    assertEquals(patches.length, 3);
    const created = stub.calls.filter((c) => c.table === 'google-calendar-event' && c.method === 'POST');
    assertEquals(created.length, 0);
  } finally {
    stub.restore();
  }
});

Deno.test('backfillCalendarEvents: recreates an event that was deleted directly in Google Calendar (404 on PATCH), and counts it', async () => {
  const stub = stubSupabase({
    dueStays: [{ id: 'stay-2' }],
    // This stub's googleEventPatchStatus 404s every PATCH, not just
    // one - the point here is the stay-level count, not which of the 3
    // event types was the one actually deleted (that's the more precise
    // billStay test above).
    stayRow: {
      ...DEFAULT_STAY_ROW,
      calendar_allday_event_id: 'deleted-allday-id',
      calendar_dropoff_event_id: 'deleted-dropoff-id',
      calendar_pickup_event_id: 'deleted-pickup-id',
    },
    googleEventPatchStatus: 404,
  });
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'backfillCalendarEvents' }));
    const data = await res.json();
    assertEquals(data.backfilledCount, 1); // 1 stay had events recreated, however many pieces

    const created = stub.calls.filter((c) => c.table === 'google-calendar-event' && c.method === 'POST');
    assertEquals(created.length, 3); // all 3 were "deleted" (404) here, so all 3 get recreated

    // The new ids got saved over the dead ones.
    const patchCalls = stub.calls.filter((c) => c.table === 'stays' && c.method === 'PATCH');
    const savedPatch = patchCalls.find((c) => (c.body as Record<string, unknown>).calendar_allday_event_id)!;
    const body = savedPatch.body as Record<string, unknown>;
    assertEquals(body.calendar_allday_event_id, 'fake-event-id');
    assertEquals(body.calendar_dropoff_event_id, 'fake-event-id');
    assertEquals(body.calendar_pickup_event_id, 'fake-event-id');
  } finally {
    stub.restore();
  }
});

Deno.test('backfillCalendarEvents: no due stays means no calendar calls at all', async () => {
  const stub = stubSupabase({ dueStays: [] });
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'backfillCalendarEvents' }));
    const data = await res.json();
    assertEquals(data.backfilledCount, 0);
    assertEquals(stub.calls.some((c) => c.table === 'google-token' || c.table === 'google-calendar-event'), false);
  } finally {
    stub.restore();
  }
});

Deno.test('backfillCalendarEvents: still returns 200 (with nothing counted) even if Google is unreachable (best-effort)', async () => {
  const stub = stubSupabase({ dueStays: [{ id: 'stay-2' }], googleTokenStatus: 500 });
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'backfillCalendarEvents' }));
    assertEquals(res.status, 200);
    const data = await res.json();
    // Nothing actually succeeded, so nothing is counted as fixed - more
    // honest than reporting stays merely "attempted."
    assertEquals(data.backfilledCount, 0);
    assertEquals(data.dogs.length, 1); // the rest of the response still comes back fine
  } finally {
    stub.restore();
  }
});

Deno.test('denyStay: requires stayId', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'denyStay' }));
    assertEquals(res.status, 400);
  } finally {
    stub.restore();
  }
});

Deno.test('denyStay: sets approval_status denied, stamps denied_at, and saves a trimmed reason', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({
      password: ADMIN_PASSWORD, action: 'denyStay', stayId: 'stay-2', denialReason: '  Fully booked that week  ',
    }));
    assertEquals(res.status, 200);
    const patchCall = stub.calls.find((c) => c.table === 'stays' && c.method === 'PATCH')!;
    const body = patchCall.body as Record<string, unknown>;
    assertEquals(body.approval_status, 'denied');
    assertEquals(typeof body.denied_at, 'string');
    assertEquals(body.denial_reason, 'Fully booked that week');
  } finally {
    stub.restore();
  }
});

Deno.test('denyStay: a blank/missing reason is saved as null, not an empty string', async () => {
  const stub = stubSupabase();
  try {
    await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'denyStay', stayId: 'stay-2' }));
    const patchCall = stub.calls.find((c) => c.table === 'stays' && c.method === 'PATCH')!;
    const body = patchCall.body as Record<string, unknown>;
    assertEquals(body.denial_reason, null);
  } finally {
    stub.restore();
  }
});

Deno.test('markPaid: requires stayId', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'markPaid' }));
    assertEquals(res.status, 400);
  } finally {
    stub.restore();
  }
});

Deno.test('markPaid: sets paid_at, nothing else', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'markPaid', stayId: 'stay-2' }));
    assertEquals(res.status, 200);
    const patchCall = stub.calls.find((c) => c.table === 'stays' && c.method === 'PATCH')!;
    assertEquals(patchCall.search, '?id=eq.stay-2');
    const body = patchCall.body as Record<string, unknown>;
    assertEquals(Object.keys(body), ['paid_at']);
    assertEquals(typeof body.paid_at, 'string');
  } finally {
    stub.restore();
  }
});

Deno.test('billStay/editStay refuse a cancelled stay, without patching it or touching the calendar (Oct 29, 2026)', async () => {
  for (const action of ['billStay', 'editStay']) {
    const stub = stubSupabase({ stayRow: { ...DEFAULT_STAY_ROW, approval_status: 'cancelled' } });
    try {
      const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action, stayId: 'stay-2', checkIn: '2026-12-01', estimatedCost: 50 }));
      assertEquals(res.status, 400);
      assertEquals(stub.calls.some((c) => c.method === 'PATCH'), false);
      assertEquals(stub.calls.some((c) => c.table === 'google-calendar-event'), false);
    } finally {
      stub.restore();
    }
  }
});

for (const [action, column] of [['billCancellationFee', 'billed_at'], ['waiveCancellationFee', 'cancellation_fee_waived_at']]) {
  Deno.test(`${action}: requires stayId`, async () => {
    const stub = stubSupabase();
    try {
      const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action }));
      assertEquals(res.status, 400);
    } finally {
      stub.restore();
    }
  });

  Deno.test(`${action}: sets only ${column}, and only on a cancelled stay`, async () => {
    const stub = stubSupabase();
    try {
      const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action, stayId: 'stay-2' }));
      assertEquals(res.status, 200);
      const patchCall = stub.calls.find((c) => c.table === 'stays' && c.method === 'PATCH')!;
      assertEquals(patchCall.search, '?id=eq.stay-2&approval_status=eq.cancelled');
      assertEquals(Object.keys(patchCall.body as Record<string, unknown>), [column]);
      assertEquals(stub.calls.some((c) => c.table === 'google-calendar-event'), false);
    } finally {
      stub.restore();
    }
  });
}

// ── Admin cancelling an approved stay (Nov 30, 2026 - Suggested by Estee) ──

function approvedStay(extra: Record<string, unknown> = {}) {
  return {
    id: 'stay-x', approval_status: 'approved',
    calendar_allday_event_id: 'ev-all', calendar_dropoff_event_id: 'ev-drop', calendar_pickup_event_id: 'ev-pick',
    ...extra,
  };
}

Deno.test('cancelStay: requires stayId', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'cancelStay', cancellationFee: 0 }));
    assertEquals(res.status, 400);
  } finally {
    stub.restore();
  }
});

Deno.test('cancelStay: rejects a missing, negative or non-numeric fee without changing anything', async () => {
  for (const cancellationFee of [undefined, -5, 'abc', null]) {
    const stay = approvedStay();
    const stub = stubSupabase({ staysById: { 'stay-x': stay } });
    try {
      const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'cancelStay', stayId: 'stay-x', cancellationFee }));
      assertEquals(res.status, 400);
      assertEquals(stub.calls.some((c) => c.method === 'PATCH'), false);
      assertEquals(stay.approval_status, 'approved');
    } finally {
      stub.restore();
    }
  }
});

Deno.test('cancelStay: cancels an approved stay with the fee admin entered, marked as by admin, and takes it off the calendar', async () => {
  const stay = approvedStay();
  const stub = stubSupabase({ staysById: { 'stay-x': stay } });
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'cancelStay', stayId: 'stay-x', cancellationFee: 87.5 }));
    assertEquals(res.status, 200);
    const s = stay as Record<string, unknown>;
    assertEquals(s.approval_status, 'cancelled');
    assertEquals(s.cancellation_fee, 87.5);
    assertEquals(s.cancelled_by, 'admin');
    assertEquals(typeof s.cancelled_at, 'string');
    const deletes = stub.calls.filter((c) => c.table === 'google-calendar-event' && c.method === 'DELETE').map((c) => c.search!.split('/').pop());
    assertEquals(deletes.sort(), ['ev-all', 'ev-drop', 'ev-pick']);
    assertEquals(s.calendar_allday_event_id, null);
    assertEquals(s.calendar_dropoff_event_id, null);
    assertEquals(s.calendar_pickup_event_id, null);
    // Hands back the refreshed admin list like every other action.
    assertEquals(Array.isArray((await res.json()).dogs), true);
  } finally {
    stub.restore();
  }
});

Deno.test('cancelStay: a $0 fee is allowed (admin waiving it up front)', async () => {
  const stay = approvedStay();
  const stub = stubSupabase({ staysById: { 'stay-x': stay } });
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'cancelStay', stayId: 'stay-x', cancellationFee: 0 }));
    assertEquals(res.status, 200);
    assertEquals((stay as Record<string, unknown>).cancellation_fee, 0);
  } finally {
    stub.restore();
  }
});

Deno.test('cancelStay: only an approved, not-yet-billed stay can be cancelled - anything else is refused and left alone', async () => {
  for (const status of ['pending', 'denied', 'cancelled']) {
    const stay = approvedStay({ approval_status: status });
    const stub = stubSupabase({ staysById: { 'stay-x': stay } });
    try {
      const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'cancelStay', stayId: 'stay-x', cancellationFee: 10 }));
      assertEquals(res.status, 409);
      assertEquals(stay.approval_status, status);
      assertEquals(stub.calls.filter((c) => c.table === 'google-calendar-event').length, 0);
      const patch = stub.calls.find((c) => c.table === 'stays' && c.method === 'PATCH')!;
      assertEquals(patch.search!.includes('billed_at=is.null'), true);
    } finally {
      stub.restore();
    }
  }
});

Deno.test('rejects an unknown action', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'deleteEverything' }));
    assertEquals(res.status, 400);
  } finally {
    stub.restore();
  }
});

// ── Client portal phase 3: date changes (Oct 30, 2026) ──────────────────────

function originalStay(approval_status: string) {
  return {
    id: 'stay-old', approval_status,
    calendar_allday_event_id: 'ev-old-all', calendar_dropoff_event_id: 'ev-old-drop', calendar_pickup_event_id: null,
  };
}

Deno.test('approveStay: approving a date change cancels the original stay with no fee and takes it off the calendar', async () => {
  const original = originalStay('approved');
  const stub = stubSupabase({
    stayRow: { ...DEFAULT_STAY_ROW, replaces_stay_id: 'stay-old' },
    staysById: { 'stay-old': original },
  });
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'approveStay', stayId: 'stay-new' }));
    assertEquals(res.status, 200);
    assertEquals(original.approval_status, 'cancelled');
    assertEquals((original as Record<string, unknown>).cancellation_fee, 0);
    assertEquals(typeof (original as Record<string, unknown>).cancelled_at, 'string');
    const deletes = stub.calls.filter((c) => c.table === 'google-calendar-event' && c.method === 'DELETE').map((c) => c.search!.split('/').pop());
    assertEquals(deletes.sort(), ['ev-old-all', 'ev-old-drop']);
    assertEquals(original.calendar_allday_event_id, null);
    assertEquals(original.calendar_dropoff_event_id, null);
  } finally {
    stub.restore();
  }
});

Deno.test('approveStay: leaves an original the client already cancelled alone', async () => {
  const original = originalStay('cancelled');
  const stub = stubSupabase({
    stayRow: { ...DEFAULT_STAY_ROW, replaces_stay_id: 'stay-old' },
    staysById: { 'stay-old': original },
  });
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'approveStay', stayId: 'stay-new' }));
    assertEquals(res.status, 200);
    assertEquals((original as Record<string, unknown>).cancellation_fee, undefined);
    assertEquals(stub.calls.filter((c) => c.table === 'google-calendar-event' && c.method === 'DELETE').length, 0);
  } finally {
    stub.restore();
  }
});

Deno.test('denyStay: denying a date change leaves the original untouched', async () => {
  const original = originalStay('approved');
  const stub = stubSupabase({
    stayRow: { ...DEFAULT_STAY_ROW, replaces_stay_id: 'stay-old' },
    staysById: { 'stay-old': original },
  });
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'denyStay', stayId: 'stay-new' }));
    assertEquals(res.status, 200);
    assertEquals(original.approval_status, 'approved');
    assertEquals(stub.calls.filter((c) => c.table === 'google-calendar-event').length, 0);
  } finally {
    stub.restore();
  }
});

// ── Statements: one text for several unbilled stays (Dec 9, 2026) ──

function unbilledStay(id: string, extra: Record<string, unknown> = {}) {
  return { id, owner_id: 'owner-1', approval_status: 'approved', billed_at: null, cancellation_fee: null, cancellation_fee_waived_at: null, ...extra };
}

Deno.test('billStatement: requires stayIds', async () => {
  const stub = stubSupabase();
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'billStatement' }));
    assertEquals(res.status, 400);
  } finally {
    stub.restore();
  }
});

Deno.test('billStatement: bills every stay together with one shared statement_id, including an owed cancellation fee', async () => {
  const staysById = {
    a: unbilledStay('a'),
    b: unbilledStay('b'),
    c: unbilledStay('c', { approval_status: 'cancelled', cancellation_fee: 50 }),
  };
  const stub = stubSupabase({ staysById });
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'billStatement', stayIds: ['a', 'b', 'c'] }));
    assertEquals(res.status, 200);
    const ids = new Set(Object.values(staysById).map((s) => (s as Record<string, unknown>).statement_id));
    assertEquals(ids.size, 1);
    const [statementId] = [...ids];
    assertEquals(typeof statementId, 'string');
    for (const s of Object.values(staysById)) assertEquals(typeof (s as Record<string, unknown>).billed_at, 'string');
  } finally {
    stub.restore();
  }
});

Deno.test('billStatement: refuses (409, nothing billed) stays from two owners, an already-billed stay, or a waived fee', async () => {
  const cases = [
    { a: unbilledStay('a'), b: unbilledStay('b', { owner_id: 'owner-2' }) },
    { a: unbilledStay('a'), b: unbilledStay('b', { billed_at: '2026-12-01T00:00:00Z' }) },
    { a: unbilledStay('a'), b: unbilledStay('b', { approval_status: 'cancelled', cancellation_fee: 50, cancellation_fee_waived_at: '2026-12-01T00:00:00Z' }) },
    { a: unbilledStay('a'), b: unbilledStay('b', { approval_status: 'pending' }) },
  ];
  for (const staysById of cases) {
    const stub = stubSupabase({ staysById });
    try {
      const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'billStatement', stayIds: ['a', 'b'] }));
      assertEquals(res.status, 409);
      assertEquals(stub.calls.some((c) => c.method === 'PATCH'), false);
    } finally {
      stub.restore();
    }
  }
});

Deno.test('markPaid: with stayIds, pays every stay on a statement at once', async () => {
  const staysById = { a: unbilledStay('a', { billed_at: 'x' }), b: unbilledStay('b', { billed_at: 'x' }) };
  const stub = stubSupabase({ staysById });
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'markPaid', stayIds: ['a', 'b'] }));
    assertEquals(res.status, 200);
    const patchCall = stub.calls.find((c) => c.table === 'stays' && c.method === 'PATCH')!;
    assertEquals(Object.keys(patchCall.body as Record<string, unknown>), ['paid_at']);
    assertEquals(typeof (staysById.a as Record<string, unknown>).paid_at, 'string');
    assertEquals(typeof (staysById.b as Record<string, unknown>).paid_at, 'string');
  } finally {
    stub.restore();
  }
});

// ── Daycare (Dec 9, 2026) ──────────────────────────────────────────────
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

function daycareStub(opts: { daycareEnabled?: boolean; ownerRate?: number | null; waiverStayId?: string | null; dogIds?: string[] } = {}) {
  const dogIds = opts.dogIds ?? ['dog-1', 'dog-2'];
  return stubSupabase({
    stayRow: { ...DEFAULT_STAY_ROW, stay_type: 'daycare', check_out: '2026-10-01', drop_time: '08:00:00', pickup_time: '17:00:00' },
    handle: (method, table, url) => {
      if (table === 'owners' && method === 'GET') {
        return ok([{ id: 'owner-1', daycare_enabled: opts.daycareEnabled ?? true, daycare_rate: opts.ownerRate ?? null }]);
      }
      if (table === 'owners' && method === 'PATCH') return ok([]);
      if (table === 'dogs' && method === 'GET' && url.searchParams.get('owner_id')) {
        return ok(dogIds.map((id, i) => ({
          id, name: ['Rex', 'Bud'][i], breed: 'Lab', dob: null, spay_neuter: 'yes',
          aggression_history: 'no', aggression_detail: null, health_concerns: 'no', health_detail: null, photo_paths: ['p.jpg'],
        })));
      }
      if (table === 'settings' && method === 'GET') return ok({ daycare_rate: 55, multi_dog_discount: 0.1 });
      if (table === 'stays' && method === 'GET' && url.searchParams.get('waiver_snapshot') === 'not.is.null') {
        return ok(opts.waiverStayId === null ? [] : [{ id: opts.waiverStayId ?? 'stay-signed' }]);
      }
      if (table === 'stays' && method === 'POST') return ok([{ id: 'stay-daycare' }]);
      if (table === 'stay_dogs' && method === 'POST') return ok([]);
      return undefined;
    },
  });
}

const BOOK = { password: ADMIN_PASSWORD, action: 'bookDaycare', ownerId: 'owner-1', dogIds: ['dog-1', 'dog-2'], date: '2026-10-01', dropTime: '08:00', pickupTime: '17:00' };

Deno.test('setOwnerDaycare saves the switch and the rate override; a bad rate is refused', async () => {
  const stub = daycareStub();
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'setOwnerDaycare', ownerId: 'owner-1', daycareEnabled: true, daycareRate: 60 }));
    assertEquals(res.status, 200);
    const patch = stub.calls.find((c) => c.table === 'owners' && c.method === 'PATCH')!;
    assertEquals(patch.body, { daycare_enabled: true, daycare_rate: 60 });
    assertEquals(patch.search?.includes('id=eq.owner-1'), true);

    const cleared = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'setOwnerDaycare', ownerId: 'owner-1', daycareRate: null }));
    assertEquals(cleared.status, 200);
    const bad = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'setOwnerDaycare', ownerId: 'owner-1', daycareRate: -1 }));
    assertEquals(bad.status, 400);
  } finally {
    stub.restore();
  }
});

Deno.test('bookDaycare is refused for an owner whose daycare switch is off, and saves nothing', async () => {
  const stub = daycareStub({ daycareEnabled: false });
  try {
    const res = await handleRequest(postRequest(BOOK));
    assertEquals(res.status, 403);
    assertEquals(stub.calls.some((c) => c.method === 'POST'), false);
  } finally {
    stub.restore();
  }
});

Deno.test('bookDaycare saves an approved daycare stay at the default rate x dogs with the 2nd-dog discount, pointing at the latest signed waiver, with one calendar event', async () => {
  const stub = daycareStub();
  try {
    const res = await handleRequest(postRequest(BOOK));
    assertEquals(res.status, 200);
    const stay = stub.calls.find((c) => c.table === 'stays' && c.method === 'POST')!.body as Record<string, unknown>;
    assertEquals(stay.stay_type, 'daycare');
    assertEquals(stay.approval_status, 'approved');
    assertEquals(stay.check_in, '2026-10-01');
    assertEquals(stay.check_out, '2026-10-01');
    assertEquals(stay.day_rate, 55);
    assertEquals(stay.estimated_cost, 104.5); // 55 + 55 x 90%
    assertEquals(stay.number_of_dogs, 2);
    assertEquals(stay.signature, 'Booked by admin');
    assertEquals(stay.waiver_stay_id, 'stay-signed');
    const links = stub.calls.find((c) => c.table === 'stay_dogs' && c.method === 'POST')!.body as Record<string, unknown>[];
    assertEquals(links.map((l) => l.name), ['Rex', 'Bud']);
    assertEquals(links[0].stay_id, 'stay-daycare');
    const events = stub.calls.filter((c) => c.table === 'google-calendar-event');
    assertEquals(events.length, 1);
    const ev = events[0].body as { summary: string; start: { dateTime: string }; end: { dateTime: string } };
    assertEquals(ev.summary, 'Rex — Daycare');
    assertEquals(ev.start.dateTime, '2026-10-01T08:00:00');
    assertEquals(ev.end.dateTime, '2026-10-01T17:00:00');
    // No texts - admin-data never sends any, and nothing else is called.
  } finally {
    stub.restore();
  }
});

Deno.test("bookDaycare uses the owner's own rate when set", async () => {
  const stub = daycareStub({ ownerRate: 40, dogIds: ['dog-1'] });
  try {
    const res = await handleRequest(postRequest({ ...BOOK, dogIds: ['dog-1'] }));
    assertEquals(res.status, 200);
    const stay = stub.calls.find((c) => c.table === 'stays' && c.method === 'POST')!.body as Record<string, unknown>;
    assertEquals(stay.day_rate, 40);
    assertEquals(stay.estimated_cost, 40);
  } finally {
    stub.restore();
  }
});

Deno.test('bookDaycare refuses an owner with no signed waiver, a dog that is not theirs, or an end time before the start', async () => {
  let stub = daycareStub({ waiverStayId: null });
  try {
    assertEquals((await handleRequest(postRequest(BOOK))).status, 409);
  } finally {
    stub.restore();
  }
  stub = daycareStub({ dogIds: ['dog-1'] }); // only one of the two requested dogs is theirs
  try {
    assertEquals((await handleRequest(postRequest(BOOK))).status, 400);
    assertEquals((await handleRequest(postRequest({ ...BOOK, dogIds: ['dog-1'], pickupTime: '07:00' }))).status, 400);
    assertEquals(stub.calls.some((c) => c.table === 'stays' && c.method === 'POST'), false);
  } finally {
    stub.restore();
  }
});

// ── Admin-booked overnight stays (Dec 14, 2026) ────────────────────────
const BOOK_STAY = {
  password: ADMIN_PASSWORD, action: 'bookStay', ownerId: 'owner-1', dogIds: ['dog-1', 'dog-2'],
  checkIn: '2026-10-01', checkOut: '2026-10-03', dropTime: '09:00', pickupTime: '17:00', estimatedCost: 413.25, notes: '  Loochu overnight  ',
};

Deno.test('bookStay saves an approved boarding stay with the given cost, signed "Booked by admin" against the latest waiver', async () => {
  // Daycare switch off: bookStay doesn't care, it's for every owner.
  const stub = daycareStub({ daycareEnabled: false });
  try {
    const res = await handleRequest(postRequest(BOOK_STAY));
    assertEquals(res.status, 200);
    const stay = stub.calls.find((c) => c.table === 'stays' && c.method === 'POST')!.body as Record<string, unknown>;
    assertEquals(stay.stay_type, 'boarding');
    assertEquals(stay.approval_status, 'approved');
    assertEquals(typeof stay.approved_at, 'string');
    assertEquals(stay.check_in, '2026-10-01');
    assertEquals(stay.check_out, '2026-10-03');
    assertEquals(stay.estimated_cost, 413.25);
    assertEquals(stay.number_of_dogs, 2);
    assertEquals(stay.notes, 'Loochu overnight');
    assertEquals(stay.signature, 'Booked by admin');
    assertEquals(stay.waiver_stay_id, 'stay-signed');
    assertEquals('day_rate' in stay, false);
    const links = stub.calls.find((c) => c.table === 'stay_dogs' && c.method === 'POST')!.body as Record<string, unknown>[];
    assertEquals(links.map((l) => l.name), ['Rex', 'Bud']);
  } finally {
    stub.restore();
  }
});

Deno.test('bookStay refuses no signed waiver, a dog that is not theirs, pickup before drop-off, or a missing cost - saving nothing', async () => {
  let stub = daycareStub({ waiverStayId: null });
  try {
    assertEquals((await handleRequest(postRequest(BOOK_STAY))).status, 409);
    assertEquals(stub.calls.some((c) => c.table === 'stays' && c.method === 'POST'), false);
  } finally {
    stub.restore();
  }
  stub = daycareStub({ dogIds: ['dog-1'] });
  try {
    assertEquals((await handleRequest(postRequest(BOOK_STAY))).status, 400);
    const one = { ...BOOK_STAY, dogIds: ['dog-1'] };
    assertEquals((await handleRequest(postRequest({ ...one, checkOut: '2026-09-30' }))).status, 400);
    assertEquals((await handleRequest(postRequest({ ...one, checkOut: '2026-10-01', pickupTime: '08:00' }))).status, 400);
    assertEquals((await handleRequest(postRequest({ ...one, estimatedCost: undefined }))).status, 400);
    assertEquals((await handleRequest(postRequest({ ...one, dogIds: [] }))).status, 400);
    assertEquals(stub.calls.some((c) => c.table === 'stays' && c.method === 'POST'), false);
  } finally {
    stub.restore();
  }
});

Deno.test('editStay on a daycare day keeps check-out on the check-in date and updates its one calendar event', async () => {
  const stub = stubSupabase({
    stayRow: { ...DEFAULT_STAY_ROW, approval_status: 'approved', stay_type: 'daycare', check_out: '2026-10-01', calendar_dropoff_event_id: 'ev-1' },
  });
  try {
    const res = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'editStay', stayId: 'stay-d', checkIn: '2026-10-02', checkOut: '2026-10-05', dropTime: '09:00', pickupTime: '15:00' }));
    assertEquals(res.status, 200);
    const patch = stub.calls.find((c) => c.table === 'stays' && c.method === 'PATCH')!.body as Record<string, unknown>;
    assertEquals(patch.check_out, '2026-10-02');
    const events = stub.calls.filter((c) => c.table === 'google-calendar-event');
    assertEquals(events.length, 1);
    assertEquals(events[0].method, 'PATCH');
    assertEquals((events[0].body as { summary: string }).summary, 'Rex — Daycare');
  } finally {
    stub.restore();
  }
});

Deno.test('setExtraCharges saves the lines on a pending request and swaps them into the estimated cost (Dec 23, 2026)', async () => {
  const stay = { id: 'stay-x', approval_status: 'pending', estimated_cost: 460, extra_charges: [{ description: 'Old', perDay: 10, days: 4 }] };
  const stub = stubSupabase({ staysById: { 'stay-x': stay } });
  try {
    const res = await handleRequest(postRequest({
      password: ADMIN_PASSWORD, action: 'setExtraCharges', stayId: 'stay-x',
      extraCharges: [{ description: ' Refrigerated food ', perDay: '10', days: 4 }, { description: 'Supplements', perDay: 2.5, days: 2 }],
    }));
    assertEquals(res.status, 200);
    assertEquals(stay.extra_charges, [{ description: 'Refrigerated food', perDay: 10, days: 4 }, { description: 'Supplements', perDay: 2.5, days: 2 }]);
    assertEquals(stay.estimated_cost, 465); // 460 - 40 old + 45 new
    // Clearing them takes the estimate back to boarding alone.
    await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'setExtraCharges', stayId: 'stay-x', extraCharges: [] }));
    assertEquals(stay.estimated_cost, 420);
  } finally {
    stub.restore();
  }
});

Deno.test('setExtraCharges refuses bad lines and a request that is no longer pending', async () => {
  const stay = { id: 'stay-y', approval_status: 'approved', estimated_cost: 420, extra_charges: [] };
  const stub = stubSupabase({ staysById: { 'stay-y': stay } });
  try {
    const ok = [{ description: 'Food', perDay: 10, days: 1 }];
    assertEquals((await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'setExtraCharges', stayId: 'stay-y', extraCharges: ok }))).status, 409);
    assertEquals(stay.estimated_cost, 420);
  } finally {
    stub.restore();
  }
  for (const bad of [[{ description: '', perDay: 1, days: 1 }], [{ description: 'x', perDay: -1, days: 1 }], [{ description: 'x', perDay: 1, days: 1.5 }], 'food']) {
    assertEquals(cleanExtraCharges(bad), null, JSON.stringify(bad));
  }
});

Deno.test('setOwnerNotes and setDogNotes save private notes and the Do not rebook flag (Dec 23, 2026)', async () => {
  const patches: { table: string; body: unknown; search: string }[] = [];
  const stub = stubSupabase({
    handle: (method, table, url, body) => {
      if (method === 'PATCH' && (table === 'owners' || table === 'dogs')) {
        patches.push({ table, body, search: url.search });
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return undefined;
    },
  });
  try {
    assertEquals((await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'setOwnerNotes', ownerId: 'owner-1', notes: '  Pays late  ' }))).status, 200);
    assertEquals((await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'setDogNotes', dogId: 'dog-1', notes: 'Bit a walker', doNotRebook: true }))).status, 200);
    assertEquals((await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'setOwnerNotes', ownerId: 'owner-1', notes: '   ' }))).status, 200);
    assertEquals(patches.map((p) => p.body), [
      { admin_notes: 'Pays late' },
      { admin_notes: 'Bit a walker', do_not_rebook: true },
      { admin_notes: null },
    ]);
    assertEquals(patches[1].search.includes('id=eq.dog-1'), true);
    // Bad input changes nothing.
    assertEquals((await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'setDogNotes', dogId: 'dog-1', doNotRebook: 'yes' }))).status, 400);
    assertEquals((await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'setDogNotes', dogId: 'dog-1' }))).status, 400);
    assertEquals((await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'setOwnerNotes', notes: 'x' }))).status, 400);
    assertEquals(patches.length, 3);
  } finally {
    stub.restore();
  }
});

Deno.test('change log actions add, edit, delete and list entries newest first (Dec 24, 2026)', async () => {
  const writes: { method: string; body: unknown; search: string }[] = [];
  const list = [{ id: 'c2', entry_date: '2026-12-24', text: 'New', created_at: 'x' }];
  const stub = stubSupabase({
    handle: (method, table, url, body) => {
      if (table !== 'change_log') return undefined;
      if (method === 'GET') {
        writes.push({ method, body: null, search: url.search });
        return new Response(JSON.stringify(list), { status: 200 });
      }
      writes.push({ method, body, search: url.search });
      return new Response(JSON.stringify([]), { status: method === 'POST' ? 201 : 200 });
    },
  });
  try {
    const listed = await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'listChangeLog' }));
    assertEquals(listed.status, 200);
    assertEquals((await listed.json()).changeLog, list);
    assertEquals(writes[0].search.includes('order=entry_date.desc'), true);

    assertEquals((await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'addChangeLog', entryDate: '2026-12-24', text: '  Updates tab  ' }))).status, 200);
    assertEquals(writes.find((w) => w.method === 'POST')?.body, { entry_date: '2026-12-24', text: 'Updates tab' });

    assertEquals((await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'editChangeLog', id: 'c2', entryDate: '2026-12-23', text: 'Fixed' }))).status, 200);
    const patch = writes.find((w) => w.method === 'PATCH')!;
    assertEquals((patch.body as { text: string }).text, 'Fixed');
    assertEquals(patch.search.includes('id=eq.c2'), true);

    assertEquals((await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'deleteChangeLog', id: 'c2' }))).status, 200);
    assertEquals(writes.some((w) => w.method === 'DELETE' && w.search.includes('id=eq.c2')), true);

    // Bad input writes nothing.
    const before = writes.length;
    assertEquals((await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'addChangeLog', entryDate: 'soon', text: 'x' }))).status, 400);
    assertEquals((await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'addChangeLog', entryDate: '2026-12-24', text: '   ' }))).status, 400);
    assertEquals((await handleRequest(postRequest({ password: ADMIN_PASSWORD, action: 'deleteChangeLog' }))).status, 400);
    assertEquals(writes.length, before);
    // Wrong password never reaches the table.
    assertEquals((await handleRequest(postRequest({ password: 'nope', action: 'listChangeLog' }))).status, 401);
  } finally {
    stub.restore();
  }
});
