import { useState } from 'react';
import { DogAnswers, IntakeScore } from './DogAnswers';
import { buildStatement, calcAge, calcCostBreakdown, calcDaycareCost, formatDate, formatMoney, isoFromLocalDate, todayISO, yesDetailText } from '../calc';
import CostBreakdown from '../CostBreakdown';
import Field from '../Field';
import { DEFAULT_DAYCARE_RATE } from '../defaults';
import { useAdminData } from './AdminData';
import { RequestCard, StayCard } from './StayCards';

// Clients tab (Dec 9, 2026): search every owner by name, dog or phone,
// then open their page - contact info, dogs, Book a stay (overnight,
// any owner - Dec 14, 2026), daycare (switch, rate and booking - admin
// only), Send Statement, every stay (the same stay cards
// as the Stays tab) and their signed waivers.
// Past Stays rows open the same page (openClient in AdminData).

const smallBtn = { padding: '4px 10px', fontSize: '0.78rem' };
const digits = v => (v || '').replace(/\D/g, '');

export default function ClientsTab() {
  const { lists, selectedClientKey, setSelectedClientKey } = useAdminData();
  const [search, setSearch] = useState('');
  const client = lists.clients.find(c => c.key === selectedClientKey) || null;

  if (client) return <ClientPage client={client} onBack={() => setSelectedClientKey(null)} />;

  const q = search.trim().toLowerCase();
  const qDigits = digits(q);
  const matches = lists.clients.filter(c =>
    !q ||
    c.name?.toLowerCase().includes(q) ||
    c.dogs.some(d => d.name?.toLowerCase().includes(q)) ||
    (qDigits.length >= 3 && digits(c.phone).includes(qDigits))
  );

  return (
    <div className="rate-setting clients-section">
      <label className="field-label">Clients</label>
      <input
        className="search-input"
        placeholder="Search by owner, dog or phone..."
        value={search}
        onChange={e => setSearch(e.target.value)}
      />
      {matches.length === 0 && <p className="empty">No clients found.</p>}
      <div className="dog-list">
        {matches.map(c => (
          <div key={c.key} className="dog-row client-row" onClick={() => setSelectedClientKey(c.key)}>
            <div className="dog-row-left">
              <div className="dog-row-name">{c.name}</div>
              <div className="dog-row-owner">{c.dogs.map(d => d.name).join(', ')} · {c.phone}</div>
            </div>
            <div className="dog-row-right">
              {c.unbilled.length > 0 && <span className="feedback-badge" title="Unbilled stays">{c.unbilled.length}</span>}
              <span className="stay-count">{c.stays.length} stay{c.stays.length !== 1 ? 's' : ''}</span>
              <span className="chevron">›</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ClientPage({ client: c, onBack }) {
  return (
    <div className="owner-detail client-page">
      <button className="back-btn" style={{ marginBottom: 12 }} onClick={onBack}>← All Clients</button>
      <h2>{c.name}</h2>

      <div className="rate-setting client-contact">
        <label className="field-label">Contact</label>
        <div className="stay-meta">Phone: {c.phone || '—'}</div>
        <div className="stay-meta">Email: {c.email || '—'}</div>
        <div className="stay-meta">Vet: {c.vetName || '—'}</div>
      </div>

      <div className="rate-setting client-dogs">
        <label className="field-label">Dogs</label>
        {c.dogs.map(d => (
          <div key={d.id} style={{ marginBottom: 6 }}>
            <div className="stay-meta">
              <strong>{d.name}</strong>
              {d.breed ? ` · ${d.breed}` : ''}
              {d.dob ? ` · DOB: ${formatDate(d.dob)} · Age: ${calcAge(d.dob)}` : ''}
              {d.spay_neuter ? ` · Spayed/neutered: ${d.spay_neuter}` : ''}
            </div>
            <IntakeScore dog={d} suffix={d.intake_check_in ? ` (latest, ${formatDate(d.intake_check_in)} stay)` : ''} />
            {d.aggression_history === 'yes' && <div className="stay-flag">⚠ Aggression noted: {yesDetailText(d.aggression_detail)}</div>}
            {d.health_concerns === 'yes' && <div className="stay-flag">⚕ Health note: {yesDetailText(d.health_detail)}</div>}
            <DogAnswers dog={d} />
            <DogNotes key={d.id} dog={d} />
          </div>
        ))}
      </div>

      <OwnerNotes key={c.key} client={c} />

      <BookStayBox client={c} />

      <DaycareBox client={c} />

      <StatementBox client={c} />

      <div className="rate-setting client-stays">
        <label className="field-label">Stay History</label>
        {c.stays.length === 0 && <p className="empty" style={{ padding: '8px 0' }}>No stays yet.</p>}
        <div className="stay-history">
          {c.stays.map(s => (s.approval_status === 'pending'
            ? <RequestCard key={s.id} stay={s} />
            : <StayCard key={s.id} stay={s} />))}
        </div>
      </div>

      <SignedWaivers stays={c.stays} />
    </div>
  );
}

// Every unbilled (finished) stay of this client's, previewed as the
// statement lines and total, with Send Statement.
function StatementBox({ client: c }) {
  const { sendStatement, sendingStatementKey, statementStatus } = useAdminData();
  const busy = sendingStatementKey === c.key;
  const status = statementStatus[c.key];
  const { lines, total } = buildStatement(c.unbilled);
  return (
    <div className="rate-setting client-statement">
      <label className="field-label">Statement</label>
      {c.unbilled.length === 0 ? (
        <p className="empty" style={{ padding: '8px 0' }}>Nothing unbilled - stays show here once they've finished.</p>
      ) : (
        <>
          <div className="stay-meta" style={{ whiteSpace: 'pre-line' }}>{lines}</div>
          <div className="stay-meta" style={{ fontWeight: 600 }}>Total: ${formatMoney(total)}</div>
          <div style={{ fontSize: '0.75rem', color: '#938A7E', marginTop: 4 }}>
            One text listing every stay above, then they all move to Awaiting Payment. Current and upcoming stays aren't included.
          </div>
        </>
      )}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
        {c.unbilled.length > 0 && (
          <button className="btn-primary" style={smallBtn} disabled={busy} onClick={() => sendStatement(c)}>
            {busy ? 'Sending...' : 'Send Statement'}
          </button>
        )}
        {status && (
          <span className={status.startsWith('Statement sent') ? 'stay-meta' : 'field-error'} style={{ fontSize: '0.78rem' }}>{status}</span>
        )}
      </div>
    </div>
  );
}

// Each signed waiver on file (one per stay that has one), newest first.
function SignedWaivers({ stays }) {
  const [openId, setOpenId] = useState(null);
  const signed = stays.filter(s => Array.isArray(s.waiver_snapshot) && s.waiver_snapshot.length > 0);
  return (
    <div className="rate-setting client-waivers">
      <label className="field-label">Signed Waivers</label>
      {signed.length === 0 && <p className="empty" style={{ padding: '8px 0' }}>No signed waivers on file.</p>}
      {signed.map(s => (
        <div key={s.id} style={{ marginBottom: 6 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="stay-meta" style={{ margin: 0 }}>
              Signed {s.submitted_at ? formatDate(s.submitted_at.slice(0, 10)) : '—'} for {formatDate(s.check_in)} – {formatDate(s.check_out)}
            </span>
            <button className="back-btn" style={{ fontSize: '0.78rem' }} onClick={() => setOpenId(id => (id === s.id ? null : s.id))}>
              {openId === s.id ? 'Hide' : 'Read'}
            </button>
          </div>
          {openId === s.id && (
            <div className="waiver-scroll" style={{ marginTop: 8, maxHeight: 260 }}>
              {s.waiver_snapshot.map((section, si) => (
                <div className="waiver-section" key={si}>
                  <div className="waiver-section-title">{section.title}</div>
                  <p>{section.body}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// Admin-booked overnight stay (Dec 14, 2026 - Suggested by Estee: "Add a
// feature so admin can book a dog's overnight stay"). Any owner with a
// signed waiver on file. Approved at once (3 calendar events), priced
// with the same math as the booking form, then the normal booking
// confirmation text goes out - after the save, since the stay has to
// exist first. The 24-hour and 2-hour reminders follow from the cron like
// any approved stay.
function BookStayBox({ client: c }) {
  const [booking, setBooking] = useState(false);
  const [status, setStatus] = useState('');
  return (
    <div className="rate-setting client-book-stay">
      <label className="field-label">Overnight Stay</label>
      {!booking && (
        <button className="btn-primary" style={smallBtn} disabled={!c.id || c.dogs.length === 0} onClick={() => { setBooking(true); setStatus(''); }}>
          Book a stay (admin)
        </button>
      )}
      {booking && <BookStayForm client={c} onDone={msg => { setBooking(false); setStatus(msg || ''); }} />}
      {status && (
        <div className={/failed|didn't/i.test(status) ? 'field-error' : 'stay-meta'} style={{ fontSize: '0.78rem', marginTop: 6 }}>{status}</div>
      )}
    </div>
  );
}

function BookStayForm({ client: c, onDone }) {
  const { api, applyDogs, settings } = useAdminData();
  const { rate, multiDogDiscount, holidayUpcharge, minimumStay, smsTemplates } = settings;
  const [dogIds, setDogIds] = useState(() => c.dogs.map(d => d.id));
  const [checkIn, setCheckIn] = useState(todayISO());
  const [checkOut, setCheckOut] = useState(() => { const d = new Date(); d.setDate(d.getDate() + 1); return isoFromLocalDate(d); });
  const [dropTime, setDropTime] = useState('09:00');
  const [pickupTime, setPickupTime] = useState('17:00');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const breakdown = dogIds.length > 0
    ? calcCostBreakdown(checkIn, checkOut, dropTime, pickupTime, rate, dogIds.length, multiDogDiscount, holidayUpcharge, minimumStay)
    : null;
  const pickupBeforeDrop = checkIn && checkOut && dropTime && pickupTime && `${checkOut}T${pickupTime}` <= `${checkIn}T${dropTime}`;
  const valid = dogIds.length > 0 && !!breakdown && !pickupBeforeDrop;
  const dogNames = c.dogs.filter(d => dogIds.includes(d.id)).map(d => d.name);

  async function book() {
    setSaving(true);
    setError('');
    const { data, error: err } = await api.admin('bookStay', {
      ownerId: c.id, dogIds, checkIn, checkOut, dropTime, pickupTime,
      estimatedCost: breakdown.total, notes: notes.trim() || null,
    });
    if (err) {
      setSaving(false);
      setError(err === 'Request failed' ? 'Failed to book. Please try again.' : err);
      return;
    }
    applyDogs(data);
    const sms = await api.text({
      type: 'confirmation', owner_name: c.name, owner_phone: c.phone,
      dog_name: dogNames.join(' & '), check_in: checkIn, check_out: checkOut,
      drop_time: dropTime, pickup_time: pickupTime, estimated_cost: breakdown.total,
      message_template: smsTemplates.confirmation,
    });
    setSaving(false);
    const dates = `${formatDate(checkIn)} – ${formatDate(checkOut)}`;
    onDone(sms.error
      ? `Booked ${dates}, but the confirmation text didn't send. Please text them yourself.`
      : `Booked ${dates}. Confirmation text sent.`);
  }

  return (
    <div className="stay-booking" style={{ marginTop: 6, padding: 10, border: '1.5px solid #3D3F42', borderRadius: 8 }}>
      <div className="stay-meta" style={{ fontWeight: 600 }}>Book a stay (admin)</div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', margin: '6px 0' }}>
        {c.dogs.map(d => (
          <label key={d.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: '0.9rem' }}>
            <input
              type="checkbox"
              checked={dogIds.includes(d.id)}
              onChange={e => setDogIds(ids => (e.target.checked ? [...ids, d.id] : ids.filter(id => id !== d.id)))}
            />
            {d.name}
          </label>
        ))}
      </div>
      <div className="field-row">
        <Field label="Drop-off date">
          <input type="date" aria-label="Stay drop-off date" value={checkIn} onChange={e => setCheckIn(e.target.value)} />
        </Field>
        <Field label="Drop-off time">
          <input type="time" aria-label="Stay drop-off time" value={dropTime} onChange={e => setDropTime(e.target.value)} />
        </Field>
      </div>
      <div className="field-row">
        <Field label="Pickup date">
          <input type="date" aria-label="Stay pickup date" value={checkOut} onChange={e => setCheckOut(e.target.value)} />
        </Field>
        <Field label="Pickup time">
          <input type="time" aria-label="Stay pickup time" value={pickupTime} onChange={e => setPickupTime(e.target.value)} />
        </Field>
      </div>
      <input
        placeholder="Notes (optional)"
        value={notes}
        onChange={e => setNotes(e.target.value)}
        style={{ width: '100%', padding: '6px 10px', border: '1.5px solid #3D3F42', borderRadius: 6, fontSize: '0.85rem' }}
      />
      {dogIds.length === 0 && <div className="stay-meta" style={{ marginTop: 6 }}>Pick at least one dog.</div>}
      {pickupBeforeDrop && <div className="field-error" style={{ fontSize: '0.78rem' }}>Pickup must be after drop-off.</div>}
      {valid && (
        <div style={{ marginTop: 6 }}>
          <CostBreakdown breakdown={breakdown} multiDogDiscount={multiDogDiscount} />
          <div className="stay-meta">Approved right away. The booking confirmation text goes to {c.phone || 'the owner'}.</div>
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
        <button className="btn-primary" style={smallBtn} disabled={!valid || saving} onClick={book}>
          {saving ? 'Booking...' : 'Book Stay'}
        </button>
        <button className="btn-secondary" style={smallBtn} disabled={saving} onClick={() => onDone('')}>Cancel</button>
        {error && <span className="field-error" style={{ fontSize: '0.78rem' }}>{error}</span>}
      </div>
    </div>
  );
}

// Admin-only daycare (Dec 9, 2026). Off for every owner until turned on
// here; only then can an admin book a daycare day for them. Owners never
// see daycare anywhere (not My Stays, not the booking form).
// Private notes (Dec 23, 2026): admin only, never in My Stays, the
// booking form or a text. They belong to the owner or the dog, so they
// carry across every stay.
function useNotesSaver() {
  const { api, applyDogs } = useAdminData();
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  async function save(action, fields, doneMsg) {
    setSaving(true);
    setStatus('');
    const { data, error } = await api.admin(action, fields);
    setSaving(false);
    if (error) {
      setStatus('Failed to save. Please try again.');
      return;
    }
    applyDogs(data);
    setStatus(doneMsg);
  }
  return { saving, status, save };
}

const notesBox = { width: '100%', padding: '8px 10px', border: '1.5px solid #3D3F42', borderRadius: 6, fontSize: '0.85rem', fontFamily: 'inherit', background: '#1C1E1F', color: '#C3BFBB' };

function OwnerNotes({ client: c }) {
  const [draft, setDraft] = useState(c.adminNotes);
  const { saving, status, save } = useNotesSaver();
  return (
    <div className="rate-setting client-notes">
      <label className="field-label">Private notes (admin only)</label>
      <textarea aria-label={`Private notes about ${c.name}`} placeholder={`Private notes about ${(c.name || '').trim().split(/\s+/)[0]}`} rows={3} style={notesBox} value={draft} onChange={e => setDraft(e.target.value)} />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 }}>
        <button className="btn-secondary" style={{ padding: '4px 10px', fontSize: '0.78rem' }} disabled={saving || !c.id || draft === c.adminNotes}
          onClick={() => save('setOwnerNotes', { ownerId: c.id, notes: draft }, 'Notes saved.')}>
          {saving ? 'Saving...' : 'Save Notes'}
        </button>
        {status && <span className="stay-meta">{status}</span>}
      </div>
    </div>
  );
}

function DogNotes({ dog: d }) {
  const [draft, setDraft] = useState(d.admin_notes);
  const { saving, status, save } = useNotesSaver();
  return (
    <div className="dog-notes">
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: '0.85rem', marginTop: 6 }}>
        <input
          type="checkbox"
          checked={d.do_not_rebook}
          disabled={saving}
          onChange={e => save('setDogNotes', { dogId: d.id, doNotRebook: e.target.checked }, e.target.checked ? `${d.name} flagged Do not rebook.` : 'Flag removed.')}
        />
        Do not rebook
      </label>
      <textarea aria-label={`Private notes about ${d.name}`} rows={2} placeholder={`Private notes about ${d.name}`} style={{ ...notesBox, marginTop: 4 }} value={draft} onChange={e => setDraft(e.target.value)} />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 }}>
        <button className="btn-secondary" style={{ padding: '4px 10px', fontSize: '0.78rem' }} disabled={saving || draft === d.admin_notes}
          onClick={() => save('setDogNotes', { dogId: d.id, notes: draft }, 'Notes saved.')}>
          {saving ? 'Saving...' : `Save ${d.name}'s Notes`}
        </button>
        {status && <span className="stay-meta">{status}</span>}
      </div>
    </div>
  );
}

function DaycareBox({ client: c }) {
  const { api, applyDogs, adminSettings, settings } = useAdminData();
  const defaultRate = adminSettings?.daycareRate ?? DEFAULT_DAYCARE_RATE;
  const rate = c.daycareRate ?? defaultRate;
  const [rateDraft, setRateDraft] = useState(c.daycareRate != null ? String(c.daycareRate) : '');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [booking, setBooking] = useState(false);

  async function update(fields, doneMsg) {
    setSaving(true);
    setStatus('');
    const { data, error } = await api.admin('setOwnerDaycare', { ownerId: c.id, ...fields });
    setSaving(false);
    if (error) {
      setStatus('Failed to save. Please try again.');
      return;
    }
    applyDogs(data);
    setStatus(doneMsg);
  }

  const draftValid = rateDraft.trim() === '' || (Number.isFinite(Number(rateDraft)) && Number(rateDraft) > 0);

  return (
    <div className="rate-setting client-daycare">
      <label className="field-label">Daycare</label>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: '0.9rem' }}>
        <input
          type="checkbox"
          checked={c.daycareEnabled}
          disabled={saving || !c.id}
          onChange={e => update({ daycareEnabled: e.target.checked }, e.target.checked ? 'Daycare turned on.' : 'Daycare turned off.')}
        />
        Daycare enabled
      </label>
      <div style={{ fontSize: '0.75rem', color: '#938A7E', marginTop: 4 }}>
        Off for every owner unless you turn it on. Owners never see daycare in My Stays. Only admins can book it.
      </div>

      <div className="stay-meta" style={{ marginTop: 8 }}>
        Daycare rate: ${formatMoney(rate)}/day {c.daycareRate != null ? '(their own rate)' : '(default)'}
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 4, flexWrap: 'wrap' }}>
        <span style={{ fontSize: '0.85rem' }}>$</span>
        <input
          type="number"
          aria-label="Their daycare rate"
          placeholder={`Default ${formatMoney(defaultRate)}`}
          value={rateDraft}
          onChange={e => setRateDraft(e.target.value)}
          style={{ width: 110, padding: '6px 10px', border: '1.5px solid #3D3F42', borderRadius: 6, fontSize: '0.85rem' }}
        />
        <button
          className="btn-secondary"
          style={smallBtn}
          disabled={saving || !draftValid || !c.id}
          onClick={() => update({ daycareRate: rateDraft.trim() === '' ? null : Number(rateDraft) }, 'Rate saved.')}
        >
          Save Rate
        </button>
        <span style={{ fontSize: '0.75rem', color: '#938A7E' }}>Leave blank for the default</span>
      </div>

      {c.daycareEnabled && !booking && (
        <button className="btn-primary" style={{ ...smallBtn, marginTop: 10 }} onClick={() => { setBooking(true); setStatus(''); }}>
          Book daycare (admin only)
        </button>
      )}
      {c.daycareEnabled && booking && (
        <BookDaycareForm
          client={c}
          rate={rate}
          multiDogDiscount={settings.multiDogDiscount}
          onDone={msg => { setBooking(false); setStatus(msg || ''); }}
        />
      )}
      {status && (
        <div className={status.startsWith('Failed') ? 'field-error' : 'stay-meta'} style={{ fontSize: '0.78rem', marginTop: 6 }}>{status}</div>
      )}
    </div>
  );
}

// One drop-in day: dogs, a date, a start and end time. No texts are sent.
function BookDaycareForm({ client: c, rate, multiDogDiscount, onDone }) {
  const { api, applyDogs } = useAdminData();
  const [dogIds, setDogIds] = useState(() => c.dogs.map(d => d.id));
  const [date, setDate] = useState(todayISO());
  const [start, setStart] = useState('08:00');
  const [end, setEnd] = useState('17:00');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const cost = calcDaycareCost(rate, dogIds.length, multiDogDiscount);
  const valid = dogIds.length > 0 && date && start && end && end > start;

  async function book() {
    setSaving(true);
    setError('');
    const { data, error: err } = await api.admin('bookDaycare', {
      ownerId: c.id, dogIds, date, dropTime: start, pickupTime: end, notes: notes.trim() || null,
    });
    setSaving(false);
    if (err) {
      setError(err === 'Request failed' ? 'Failed to book. Please try again.' : err);
      return;
    }
    applyDogs(data);
    onDone(`Daycare booked for ${formatDate(date)}.`);
  }

  return (
    <div className="daycare-booking" style={{ marginTop: 10, padding: 10, border: '1.5px solid #3D3F42', borderRadius: 8 }}>
      <div className="stay-meta" style={{ fontWeight: 600 }}>Book daycare (admin only)</div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', margin: '6px 0' }}>
        {c.dogs.map(d => (
          <label key={d.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: '0.9rem' }}>
            <input
              type="checkbox"
              checked={dogIds.includes(d.id)}
              onChange={e => setDogIds(ids => (e.target.checked ? [...ids, d.id] : ids.filter(id => id !== d.id)))}
            />
            {d.name}
          </label>
        ))}
      </div>
      <div className="field-row">
        <Field label="Date">
          <input type="date" aria-label="Daycare date" value={date} onChange={e => setDate(e.target.value)} />
        </Field>
      </div>
      <div className="field-row">
        <Field label="Start time">
          <input type="time" aria-label="Daycare start time" value={start} onChange={e => setStart(e.target.value)} />
        </Field>
        <Field label="End time">
          <input type="time" aria-label="Daycare end time" value={end} onChange={e => setEnd(e.target.value)} />
        </Field>
      </div>
      <input
        placeholder="Notes (optional)"
        value={notes}
        onChange={e => setNotes(e.target.value)}
        style={{ width: '100%', padding: '6px 10px', border: '1.5px solid #3D3F42', borderRadius: 6, fontSize: '0.85rem' }}
      />
      <div className="stay-meta" style={{ marginTop: 6 }}>
        {dogIds.length === 0
          ? 'Pick at least one dog.'
          : `$${formatMoney(rate)}/day${cost.extraDogs > 0 ? ` + ${cost.extraDogs} more dog${cost.extraDogs > 1 ? 's' : ''} at ${100 - multiDogDiscount * 100}%` : ''} = $${formatMoney(cost.total)} · No text is sent.`}
      </div>
      {start && end && end <= start && <div className="field-error" style={{ fontSize: '0.78rem' }}>The end time must be after the start time.</div>}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
        <button className="btn-primary" style={smallBtn} disabled={!valid || saving} onClick={book}>
          {saving ? 'Booking...' : 'Book Daycare'}
        </button>
        <button className="btn-secondary" style={smallBtn} disabled={saving} onClick={() => onDone('')}>Cancel</button>
        {error && <span className="field-error" style={{ fontSize: '0.78rem' }}>{error}</span>}
      </div>
    </div>
  );
}
