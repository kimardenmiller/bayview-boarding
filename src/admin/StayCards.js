import { formatDate, calcAge, formatMoney, policyCancellationFee, formatDaycareBreakdownText, yesDetailText } from '../calc';
import { DogAnswers, IntakeScore, MeetGreetTimes } from './DogAnswers';
import CostBreakdown from '../CostBreakdown';
import Field from '../Field';
import { useAdminData } from './AdminData';
import { cancellationFeeOwed } from './stayLists';

// The admin stay cards (Dec 9, 2026 - moved out of AdminPanel.js for the
// tabbed redesign, markup unchanged). Both read their state and actions
// from the AdminData provider, so the same card works in any tab.
//   RequestCard - a pending request: details + Edit/Approve/Deny.
//   StayCard    - every other list: details + Edit/Save, Send Billing
//                 Text, Mark Paid, Cancel Stay, cancellation-fee buttons.

const smallBtn = { padding: '4px 10px', fontSize: '0.78rem' };

function photoEntriesFor(s) {
  return s.perDog.flatMap(pd => (pd.photoUrls || []).map((url, pi) => ({ name: pd.name, photoUrl: url, photoIndex: pi + 1 })));
}

function PhotoRow({ stay }) {
  const photoEntries = photoEntriesFor(stay);
  if (photoEntries.length === 0) return null;
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6, marginBottom: 6 }}>
      {photoEntries.map((p, i) => (
        <img key={i} src={p.photoUrl} alt={`${p.name} #${p.photoIndex}`} className="dog-photo-thumb" />
      ))}
    </div>
  );
}

// An admin-booked stay - a daycare day (Dec 9, 2026) or an overnight
// stay (Dec 14, 2026) - has no signature of its own; it points at the
// owner's most recent signed waiver, shown here.
function WaiverToggle({ stay }) {
  const { expandedWaiver, setExpandedWaiver, lists } = useAdminData();
  if (stay.waiver_stay_id || stay.stay_type === 'daycare') {
    const signed = stay.waiver_stay_id ? lists.stayById.get(stay.waiver_stay_id) : null;
    if (!signed) return null;
    return (
      <>
        <div className="stay-meta" style={{ marginTop: 6 }}>
          Booked by admin · Waiver: signed with their {formatDate(signed.check_in)} – {formatDate(signed.check_out)} stay
        </div>
        <WaiverToggle stay={{ id: stay.id, waiver_snapshot: signed.waiver_snapshot }} />
      </>
    );
  }
  if (!Array.isArray(stay.waiver_snapshot) || stay.waiver_snapshot.length === 0) return null;
  return (
    <div style={{ marginTop: 6 }}>
      <button
        className="back-btn"
        style={{ fontSize: '0.78rem' }}
        onClick={() => setExpandedWaiver(w => (w === stay.id ? null : stay.id))}
      >
        {expandedWaiver === stay.id ? 'Hide waiver as signed' : 'View waiver as signed'}
      </button>
      {expandedWaiver === stay.id && (
        <div className="waiver-scroll" style={{ marginTop: 8, maxHeight: 260 }}>
          {stay.waiver_snapshot.map((section, si) => (
            <div className="waiver-section" key={si}>
              <div className="waiver-section-title">{section.title}</div>
              <p>{section.body}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Dates/times (+ Daily Rate/Holiday % on approved stays) and the
// editable final cost, shared by both cards' Edit mode.
function EditFields({ stay, showRates, breakdown }) {
  const { billingFieldFor, updateBillingField, settings } = useAdminData();
  const s = stay;
  const isDaycare = s.stay_type === 'daycare';
  if (isDaycare) {
    // One date, a start and end time, and the rate saved at booking.
    return (
      <>
        <div className="field-row" style={{ marginTop: 8 }}>
          <Field label="Date">
            <input type="date" value={billingFieldFor(s, 'checkIn', s.check_in)} onChange={e => updateBillingField(s.id, 'checkIn', e.target.value)} />
          </Field>
        </div>
        <div className="field-row">
          <Field label="Start time">
            <input type="time" value={billingFieldFor(s, 'dropTime', s.drop_time ? s.drop_time.slice(0, 5) : '')} onChange={e => updateBillingField(s.id, 'dropTime', e.target.value)} />
          </Field>
          <Field label="End time">
            <input type="time" value={billingFieldFor(s, 'pickupTime', s.pickup_time ? s.pickup_time.slice(0, 5) : '')} onChange={e => updateBillingField(s.id, 'pickupTime', e.target.value)} />
          </Field>
        </div>
        <DaycareBreakdown stay={s} />
        <CostInput stay={s} />
      </>
    );
  }
  return (
    <>
      <div className="field-row" style={{ marginTop: 8 }}>
        <Field label="Check-in">
          <input type="date" value={billingFieldFor(s, 'checkIn', s.check_in)} onChange={e => updateBillingField(s.id, 'checkIn', e.target.value)} />
        </Field>
        <Field label="Check-out">
          <input type="date" value={billingFieldFor(s, 'checkOut', s.check_out)} onChange={e => updateBillingField(s.id, 'checkOut', e.target.value)} />
        </Field>
      </div>
      <div className="field-row">
        <Field label="Drop-off time">
          <input type="time" value={billingFieldFor(s, 'dropTime', s.drop_time ? s.drop_time.slice(0, 5) : '')} onChange={e => updateBillingField(s.id, 'dropTime', e.target.value)} />
        </Field>
        <Field label="Pickup time">
          <input type="time" value={billingFieldFor(s, 'pickupTime', s.pickup_time ? s.pickup_time.slice(0, 5) : '')} onChange={e => updateBillingField(s.id, 'pickupTime', e.target.value)} />
        </Field>
      </div>
      {showRates && (
        <div className="field-row">
          <Field label="Daily Rate">
            <input type="number" value={billingFieldFor(s, 'dayRate', String(settings.rate))} onChange={e => updateBillingField(s.id, 'dayRate', e.target.value)} />
          </Field>
          <Field label="Holiday Upcharge %">
            <input type="number" value={billingFieldFor(s, 'holidayUpchargePct', String(settings.holidayUpcharge * 100))} onChange={e => updateBillingField(s.id, 'holidayUpchargePct', e.target.value)} />
          </Field>
        </div>
      )}
      <CostBreakdown breakdown={breakdown} multiDogDiscount={settings.multiDogDiscount} extraCharges={s.extra_charges} />
      <CostInput stay={s} />
    </>
  );
}

// The editable final cost + Recalculate, shared by boarding and daycare.
function CostInput({ stay: s }) {
  const { billingFieldFor, updateBillingField, recalculateBilling } = useAdminData();
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
      <span style={{ fontSize: '0.85rem' }}>$</span>
      <input
        type="number"
        value={billingFieldFor(s, 'finalCost', s.estimated_cost != null ? String(s.estimated_cost) : '')}
        onChange={e => updateBillingField(s.id, 'finalCost', e.target.value)}
        style={{ width: 80, padding: '6px 10px', border: '1.5px solid #3D3F42', borderRadius: 6, fontSize: '0.85rem' }}
      />
      <button className="btn-secondary" style={smallBtn} onClick={() => recalculateBilling(s)}>Recalculate</button>
    </div>
  );
}

// A daycare day's cost lines, at the rate saved on the stay.
function DaycareBreakdown({ stay }) {
  const { daycareCostFor, settings } = useAdminData();
  const cost = daycareCostFor(stay);
  return (
    <div className="cost-breakdown" style={{ whiteSpace: 'pre-line' }}>
      {formatDaycareBreakdownText(cost, settings.multiDogDiscount)}
      {'\n'}= ${formatMoney(cost.total)}
    </div>
  );
}

function StatusText({ text }) {
  if (!text) return null;
  return <span className="field-error" style={{ fontSize: '0.78rem' }}>{text}</span>;
}

// A request's extra charges (Dec 23, 2026): lines admin types in after
// reading the feeding answer - a description, $ per day and days (every
// night of the stay by default). Save Charges stores them and adds them
// to the estimate; Resend Confirmation texts them to the owner.
function ExtraChargesBox({ stay: s }) {
  const {
    extraLinesFor, extrasDirty, setExtraLines, addExtraLine, discardExtraLines, saveExtraCharges,
    resendConfirmation, savingExtrasId, extrasStatus,
  } = useAdminData();
  const lines = extraLinesFor(s);
  const dirty = extrasDirty(s);
  const busy = savingExtrasId === s.id;
  const setField = (i, field, value) => setExtraLines(s.id, lines.map((l, j) => j === i ? { ...l, [field]: value } : l));
  return (
    <div className="extra-charges">
      <div className="field-label" style={{ marginBottom: 4 }}>Extra charges</div>
      {lines.map((l, i) => (
        <div className="extra-charge-row" key={i}>
          <input aria-label={`Extra charge ${i + 1} description`} placeholder="Refrigerated food" value={l.description} onChange={e => setField(i, 'description', e.target.value)} />
          <input aria-label={`Extra charge ${i + 1} per day`} type="number" min="0" step="0.01" placeholder="$/day" value={l.perDay} onChange={e => setField(i, 'perDay', e.target.value)} />
          <input aria-label={`Extra charge ${i + 1} days`} type="number" min="1" step="1" placeholder="days" value={l.days} onChange={e => setField(i, 'days', e.target.value)} />
          <button type="button" className="btn-secondary" style={smallBtn} aria-label={`Remove extra charge ${i + 1}`} onClick={() => setExtraLines(s.id, lines.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" className="btn-secondary" style={smallBtn} onClick={() => addExtraLine(s)}>+ Add charge</button>
        {dirty && (
          <>
            <button type="button" className="btn-primary" style={smallBtn} disabled={busy} onClick={() => saveExtraCharges(s)}>
              {busy ? 'Saving...' : 'Save Charges'}
            </button>
            <button type="button" className="btn-secondary" style={smallBtn} onClick={() => discardExtraLines(s.id)}>Cancel</button>
          </>
        )}
        {!dirty && (s.extra_charges || []).length > 0 && (
          <button type="button" className="btn-secondary" style={smallBtn} disabled={busy} onClick={() => resendConfirmation(s)}>
            {busy ? 'Sending...' : 'Resend Confirmation'}
          </button>
        )}
      </div>
      {extrasStatus[s.id] && <div className="stay-meta" style={{ marginTop: 4 }}>{extrasStatus[s.id]}</div>}
    </div>
  );
}

// Each dog's intake score (Dec 26, 2026), always at the top of the card,
// right under its title - on every list, not only Requests. Daycare days
// are never scored, so they show nothing rather than "Not scored".
function IntakeScores({ stay: s }) {
  if (s.stay_type === 'daycare') return null;
  return s.perDog.map((pd, i) => (
    <IntakeScore key={i} dog={pd} prefix={s.perDog.length > 1 ? `${pd.name} — ` : ''} />
  ));
}

export function RequestCard({ stay: s }) {
  const {
    expandedStayId, setExpandedStayId, editingStayId, setEditingStayId, lists,
    denyReasonDrafts, setDenyReasonDrafts, sendingRequestId, requestActionStatus,
    approveRequest, denyRequest, saveStayEdits, savingStayEditId, cancelStayEdits, costBreakdownFor,
  } = useAdminData();
  const { stayById } = lists;
  const isExpanded = expandedStayId === s.id;
  const isEditingRequest = editingStayId === s.id;
  return (
    <div className="stay-card">
      <div
        className="stay-dates"
        style={{ cursor: 'pointer', justifyContent: 'space-between' }}
        onClick={() => setExpandedStayId(isExpanded ? null : s.id)}
      >
        <span>{s.dogNames.join(' & ')} — {s.ownerName}</span>
        <button className="btn-secondary" style={{ ...smallBtn, flexShrink: 0 }}>
          {isExpanded ? 'Hide' : 'View'}
        </button>
      </div>
      <IntakeScores stay={s} />
      <div className="stay-meta">{formatDate(s.check_in)} – {formatDate(s.check_out)}</div>
      {s.perDog.filter(pd => pd.doNotRebook).map((pd, i) => (
        <div key={i} className="stay-flag stay-flag--do-not-rebook">
          ⚠ Do not rebook: {pd.name}{pd.adminNotes ? ` — ${pd.adminNotes}` : ''}
        </div>
      ))}
      <MeetGreetTimes options={s.meet_greet_options} />
      {s.replaces_stay_id && (
        <div className="stay-meta" style={{ color: '#B7791F' }}>
          Date change for their {stayById.has(s.replaces_stay_id)
            ? `${formatDate(stayById.get(s.replaces_stay_id).check_in)} – ${formatDate(stayById.get(s.replaces_stay_id).check_out)}`
            : 'earlier'} stay - approving cancels that one (no fee)
        </div>
      )}
      {isExpanded && (
        <div style={{ marginTop: 8 }}>
          <div className="stay-meta">{s.ownerPhone}</div>
          <PhotoRow stay={s} />
          {!isEditingRequest ? (
            <>
              <div className="stay-meta">
                Drop-off: {s.drop_time ? s.drop_time.slice(0, 5) : '—'} · Pickup: {s.pickup_time ? s.pickup_time.slice(0, 5) : '—'}
              </div>
              <div className="stay-meta">
                Estimated cost: {s.estimated_cost != null ? `$${formatMoney(s.estimated_cost)}` : '—'}
              </div>
              <ExtraChargesBox stay={s} />
              {s.perDog.map((pd, i) => (
                <div key={i}>
                  {pd.breed && (
                    <div className="stay-meta">
                      {s.perDog.length > 1 ? `${pd.name} — ` : ''}{pd.breed}
                      {pd.dob && ` · DOB: ${formatDate(pd.dob)} · Age: ${calcAge(pd.dob)}`}
                    </div>
                  )}
                  {pd.aggression_history === 'yes' && <div className="stay-flag">⚠ {s.perDog.length > 1 ? `${pd.name}: ` : ''}Aggression noted: {yesDetailText(pd.aggression_detail)}</div>}
                  {pd.health_concerns === 'yes' && <div className="stay-flag">⚕ {s.perDog.length > 1 ? `${pd.name}: ` : ''}Health note: {yesDetailText(pd.health_detail)}</div>}
                  <DogAnswers dog={pd} prefix={s.perDog.length > 1 ? `${pd.name} — ` : ''} />
                </div>
              ))}
              {s.notes && <div className="stay-notes">"{s.notes}"</div>}
              <WaiverToggle stay={s} />
              <div style={{ marginTop: 8 }}>
                <input
                  placeholder="Reason for declining (optional, included in the text if you deny)"
                  value={denyReasonDrafts[s.id] || ''}
                  onChange={e => setDenyReasonDrafts(prev => ({ ...prev, [s.id]: e.target.value }))}
                  style={{ width: '100%', padding: '6px 10px', border: '1.5px solid #3D3F42', borderRadius: 6, fontSize: '0.85rem' }}
                />
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
                <button className="btn-secondary" style={smallBtn} onClick={() => setEditingStayId(s.id)}>
                  Edit
                </button>
                <button className="btn-primary" style={smallBtn} disabled={sendingRequestId === s.id} onClick={() => approveRequest(s)}>
                  {sendingRequestId === s.id ? 'Sending...' : 'Approve'}
                </button>
                <button
                  className="btn-secondary"
                  style={{ ...smallBtn, color: '#C0392B', borderColor: '#C0392B' }}
                  disabled={sendingRequestId === s.id}
                  onClick={() => denyRequest(s)}
                >
                  Deny
                </button>
                <StatusText text={requestActionStatus[s.id]} />
              </div>
            </>
          ) : (
            <>
              <EditFields stay={s} showRates={false} breakdown={costBreakdownFor(s)} />
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
                <button className="btn-primary" style={smallBtn} disabled={savingStayEditId === s.id} onClick={() => saveStayEdits(s)}>
                  {savingStayEditId === s.id ? 'Saving...' : 'Save'}
                </button>
                <button className="btn-secondary" style={smallBtn} onClick={() => cancelStayEdits(s.id)}>
                  Cancel
                </button>
                <StatusText text={requestActionStatus[s.id]} />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// `summary` is an optional extra line under the dates (Current shows the
// pickup time there).
export function StayCard({ stay: s, summary }) {
  const {
    expandedStayId, setExpandedStayId, editingStayId, setEditingStayId, lists, settings,
    billingFieldFor, costBreakdownFor, sendingBillId, billingSendStatus, markingPaidId, paidStatus,
    requestActionStatus, savingStayEditId, saveStayEdits, cancelStayEdits, sendBill, markPaid,
    sendCancellationFee, waiveCancellationFee, cancelingStayId, setCancelingStayId, openCancelBox,
    cancelFeeDrafts, setCancelFeeDrafts, cancelSendingId, cancelStatus, cancelStayAsAdmin,
  } = useAdminData();
  const { replacedByStayId } = lists;
  const isExpanded = expandedStayId === s.id;
  const isEditing = editingStayId === s.id;
  // Billed on a statement and not paid yet: it's billed and paid with the
  // statement (Awaiting Payment), not on its own.
  const onStatement = !!s.statement_id && !s.paid_at;
  // Computed whenever the card is open, so the math behind the cost is
  // always visible, not only in Edit.
  const breakdown = isExpanded ? costBreakdownFor(s) : null;
  return (
    <div className="stay-card">
      <div
        className="stay-dates"
        style={{ cursor: 'pointer', justifyContent: 'space-between' }}
        onClick={() => {
          setExpandedStayId(isExpanded ? null : s.id);
          if (isExpanded) setEditingStayId(null);
        }}
      >
        <span>
          {s.dogNames.join(' & ')} — {s.ownerName}
          {s.stay_type === 'daycare' && (
            <span className="stay-daycare-badge" style={{ marginLeft: 8, verticalAlign: 'middle' }}>Daycare</span>
          )}
          {s.approval_status === 'denied' && (
            <span className="stay-flag" style={{ marginLeft: 8, verticalAlign: 'middle' }}>Rejected</span>
          )}
          {s.approval_status === 'cancelled' && (
            <span className="stay-flag" style={{ marginLeft: 8, verticalAlign: 'middle' }}>Cancelled</span>
          )}
          {s.paid_at && (
            <span className="stay-paid-badge" style={{ marginLeft: 8, verticalAlign: 'middle' }}>Paid</span>
          )}
        </span>
        <button className="btn-secondary" style={{ ...smallBtn, flexShrink: 0 }}>
          {isExpanded ? 'Hide' : 'View'}
        </button>
      </div>
      <IntakeScores stay={s} />
      <div className="stay-meta">
        {s.stay_type === 'daycare' ? formatDate(s.check_in) : `${formatDate(s.check_in)} – ${formatDate(s.check_out)}`}
      </div>
      {summary && <div className="stay-meta">{summary}</div>}
      {isExpanded && (
        <div style={{ marginTop: 8 }}>
          <div className="stay-meta">{s.ownerPhone}</div>
          {onStatement && (
            <div className="stay-meta" style={{ color: '#B7791F' }}>
              Billed on a statement - mark it paid from the statement in Awaiting Payment.
            </div>
          )}
          {s.approval_status === 'denied' && s.denial_reason && (
            <div className="stay-notes">Reason given: "{s.denial_reason}"</div>
          )}
          <PhotoRow stay={s} />
          {s.approval_status === 'cancelled' && (
            <div className="stay-meta">
              {replacedByStayId.has(s.id)
                ? `Replaced by a date change (${formatDate(replacedByStayId.get(s.id).check_in)} – ${formatDate(replacedByStayId.get(s.id).check_out)})`
                : s.cancelled_by === 'admin' ? 'Cancelled by admin' : 'Cancelled by the client'}{s.cancelled_at ? ` on ${formatDate(s.cancelled_at.slice(0, 10))}` : ''} · {
                Number(s.cancellation_fee) > 0
                  ? `Cancellation fee: $${formatMoney(s.cancellation_fee)} of a $${formatMoney(s.estimated_cost)} estimate${s.cancellation_fee_waived_at ? ' (waived)' : ''}`
                  : 'No cancellation fee'
              }
            </div>
          )}
          {!isEditing ? (
            <>
              <div className="stay-meta">
                Drop-off: {billingFieldFor(s, 'dropTime', s.drop_time ? s.drop_time.slice(0, 5) : '') || '—'} · Pickup: {billingFieldFor(s, 'pickupTime', s.pickup_time ? s.pickup_time.slice(0, 5) : '') || '—'}
              </div>
              {/* A cancelled stay's money is its fee (shown above), not the stay's own cost. */}
              {s.approval_status !== 'cancelled' && (
                <>
                  <div className="stay-meta">
                    {s.paid_at ? 'Paid cost' : s.billed_at ? 'Billed cost' : 'Estimated cost'}: {(() => {
                      const fc = billingFieldFor(s, 'finalCost', s.estimated_cost != null ? String(s.estimated_cost) : '');
                      return fc ? `$${formatMoney(fc)}` : '—';
                    })()}
                  </div>
                  {s.stay_type === 'daycare'
                    ? <DaycareBreakdown stay={s} />
                    : <CostBreakdown breakdown={breakdown} multiDogDiscount={settings.multiDogDiscount} extraCharges={s.extra_charges} />}
                </>
              )}
              {s.perDog.map((pd, i) => (
                <div key={i}>
                  {(pd.breed || pd.dob) && (
                    <div className="stay-meta">
                      {s.perDog.length > 1 ? `${pd.name} — ` : ''}{pd.breed}
                      {pd.dob && `${pd.breed ? ' · ' : ''}DOB: ${formatDate(pd.dob)} · Age at stay: ${calcAge(pd.dob)}`}
                    </div>
                  )}
                  {pd.aggression_history === 'yes' && <div className="stay-flag">⚠ {s.perDog.length > 1 ? `${pd.name}: ` : ''}Aggression noted: {yesDetailText(pd.aggression_detail)}</div>}
                  {pd.health_concerns === 'yes' && <div className="stay-flag">⚕ {s.perDog.length > 1 ? `${pd.name}: ` : ''}Health note: {yesDetailText(pd.health_detail)}</div>}
                  <DogAnswers dog={pd} prefix={s.perDog.length > 1 ? `${pd.name} — ` : ''} />
                </div>
              ))}
              {s.notes && <div className="stay-notes">"{s.notes}"</div>}
              <WaiverToggle stay={s} />
            </>
          ) : (
            <EditFields stay={s} showRates breakdown={breakdown} />
          )}
          {cancellationFeeOwed(s) && !s.paid_at && !onStatement && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
              <button className="btn-primary" style={smallBtn} disabled={sendingBillId === s.id} onClick={() => sendCancellationFee(s)}>
                {sendingBillId === s.id ? 'Sending...' : s.billed_at ? 'Resend Fee Text' : 'Send Fee Text'}
              </button>
              {!s.billed_at && (
                <button className="btn-secondary" style={smallBtn} disabled={sendingBillId === s.id} onClick={() => waiveCancellationFee(s)}>
                  Waive Fee
                </button>
              )}
              {s.billed_at && (
                <button
                  className="btn-primary"
                  style={{ ...smallBtn, background: '#7D9B76' }}
                  disabled={markingPaidId === s.id}
                  onClick={() => markPaid(s)}
                >
                  {markingPaidId === s.id ? 'Saving...' : 'Mark Paid'}
                </button>
              )}
              <StatusText text={billingSendStatus[s.id]} />
              <StatusText text={paidStatus[s.id]} />
            </div>
          )}
          {s.approval_status === 'approved' && !s.paid_at && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
              {isEditing ? (
                <>
                  <button className="btn-primary" style={smallBtn} disabled={savingStayEditId === s.id} onClick={() => saveStayEdits(s)}>
                    {savingStayEditId === s.id ? 'Saving...' : 'Save'}
                  </button>
                  <button className="btn-secondary" style={smallBtn} onClick={() => cancelStayEdits(s.id)}>
                    Cancel
                  </button>
                </>
              ) : (
                <button className="btn-secondary" style={smallBtn} onClick={() => setEditingStayId(s.id)}>
                  Edit
                </button>
              )}
              {!onStatement && (
                <button className="btn-primary" style={smallBtn} disabled={sendingBillId === s.id} onClick={() => sendBill(s)}>
                  {sendingBillId === s.id ? 'Sending...' : 'Send Billing Text'}
                </button>
              )}
              {s.billed_at && !onStatement && (
                <button
                  className="btn-primary"
                  style={{ ...smallBtn, background: '#7D9B76' }}
                  disabled={markingPaidId === s.id}
                  onClick={() => markPaid(s)}
                >
                  {markingPaidId === s.id ? 'Saving...' : 'Mark Paid'}
                </button>
              )}
              <StatusText text={billingSendStatus[s.id]} />
              <StatusText text={paidStatus[s.id]} />
              <StatusText text={requestActionStatus[s.id]} />
              {!s.billed_at && !isEditing && cancelingStayId !== s.id && (
                <button className="btn-secondary" style={smallBtn} onClick={() => openCancelBox(s)}>
                  Cancel Stay
                </button>
              )}
            </div>
          )}
          {s.approval_status === 'approved' && !s.billed_at && cancelingStayId === s.id && (() => {
            const { percent } = policyCancellationFee(settings.cancellationPolicy, s.check_in, s.drop_time, s.estimated_cost);
            const draft = cancelFeeDrafts[s.id] ?? '';
            const feeValid = draft.trim() !== '' && Number.isFinite(Number(draft)) && Number(draft) >= 0;
            return (
              <div style={{ marginTop: 10, padding: 10, border: '1.5px solid #3D3F42', borderRadius: 8 }}>
                <div className="stay-meta">
                  {s.stay_type === 'daycare'
                    ? 'Cancel this daycare day. No text is sent.'
                    : `Cancel this stay and text ${s.ownerName} that it's cancelled.`} Policy: {percent}% of the ${formatMoney(s.estimated_cost)} estimate - change the fee if you like ($0 for no fee).
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
                  <label htmlFor={`cancel-fee-${s.id}`} style={{ fontSize: '0.85rem' }}>Cancellation fee</label>
                  <span style={{ fontSize: '0.85rem' }}>$</span>
                  <input
                    id={`cancel-fee-${s.id}`}
                    type="number"
                    min="0"
                    value={draft}
                    onChange={e => setCancelFeeDrafts(prev => ({ ...prev, [s.id]: e.target.value }))}
                    style={{ width: 90, padding: '6px 10px', border: '1.5px solid #3D3F42', borderRadius: 6, fontSize: '0.85rem' }}
                  />
                  <button
                    className="btn-primary"
                    style={{ ...smallBtn, background: '#B5543C' }}
                    disabled={!feeValid || cancelSendingId === s.id}
                    onClick={() => cancelStayAsAdmin(s)}
                  >
                    {cancelSendingId === s.id ? 'Cancelling...' : 'Confirm Cancellation'}
                  </button>
                  <button className="btn-secondary" style={smallBtn} disabled={cancelSendingId === s.id} onClick={() => setCancelingStayId(null)}>
                    Keep Stay
                  </button>
                  <StatusText text={cancelStatus[s.id]} />
                </div>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}
