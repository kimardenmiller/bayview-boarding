import { useState } from 'react';
import { useAdminData } from './AdminData';
import { RequestCard, StayCard } from './StayCards';
import { formatDate, formatMoney, formatShortDate, formatTime12h } from '../calc';

// Stays tab: the calendar resync button, then one sub-tab per stay list
// (Current, Requests, Upcoming, Unbilled, Awaiting Payment, Past Stays),
// each with a count. Current opens by default.
// Every sub-tab stays mounted (just hidden), so an open card or an
// unsaved edit survives switching between them.

const hint = { fontSize: '0.75rem', color: '#6B7A8A', marginTop: 4 };

function Badge({ count }) {
  if (!count) return null;
  return <span className="feedback-badge" style={{ marginLeft: 6 }}>{count}</span>;
}

export default function StaysTab() {
  const { lists, openClient } = useAdminData();
  const {
    currentStays, pendingRequests, upcomingStays, unbilledStays,
    awaitingPaymentStays, awaitingStatements, pastStaysOwners,
  } = lists;
  const [section, setSection] = useState('current');
  const [search, setSearch] = useState('');

  const q = search.toLowerCase();
  const filteredOwners = pastStaysOwners.filter(o =>
    o.ownerName?.toLowerCase().includes(q) || o.dogNames.some(n => n.toLowerCase().includes(q))
  );
  const awaitingCount = awaitingPaymentStays.length + awaitingStatements.length;

  const sections = [
    { key: 'current', label: 'Current', count: currentStays.length },
    { key: 'requests', label: 'Requests', count: pendingRequests.length },
    { key: 'upcoming', label: 'Upcoming', count: upcomingStays.length },
    { key: 'unbilled', label: 'Unbilled', count: unbilledStays.length },
    { key: 'awaiting', label: 'Awaiting Payment', count: awaitingCount },
    { key: 'past', label: 'Past Stays', count: 0 },
  ];

  return (
    <>
      <CalendarResync />

      <div className="admin-subtabs" role="tablist" aria-label="Stay lists">
        {sections.map(({ key, label, count }) => (
          <button
            key={key}
            role="tab"
            aria-selected={section === key}
            className={`admin-subtab${section === key ? ' active' : ''}`}
            onClick={() => setSection(key)}
          >
            {label}<Badge count={count} />
          </button>
        ))}
      </div>

      <div role="tabpanel" hidden={section !== 'current'} className="rate-setting current-section">
        <label className="field-label">
          Here Now <Badge count={currentStays.length} />
        </label>
        {currentStays.length === 0 && <p className="empty" style={{ padding: '8px 0' }}>No dogs here right now.</p>}
        <div className="stay-history">
          {currentStays.map(s => (
            <StayCard
              key={s.id}
              stay={s}
              summary={`Pickup: ${formatShortDate(s.check_out)}${s.pickup_time ? ` at ${formatTime12h(s.pickup_time.slice(0, 5))}` : ''}`}
            />
          ))}
        </div>
      </div>

      <div role="tabpanel" hidden={section !== 'requests'} className="rate-setting requests-section">
        <label className="field-label">
          Requests <Badge count={pendingRequests.length} />
        </label>
        {pendingRequests.length === 0 && <p className="empty" style={{ padding: '8px 0' }}>No pending requests right now.</p>}
        <div className="stay-history">
          {pendingRequests.map(s => <RequestCard key={s.id} stay={s} />)}
        </div>
      </div>

      <div role="tabpanel" hidden={section !== 'upcoming'} className="rate-setting upcoming-section">
        <label className="field-label">
          Upcoming <Badge count={upcomingStays.length} />
        </label>
        {upcomingStays.length === 0 && <p className="empty" style={{ padding: '8px 0' }}>No upcoming stays.</p>}
        <div className="stay-history">
          {upcomingStays.map(s => <StayCard key={s.id} stay={s} />)}
        </div>
      </div>

      <div role="tabpanel" hidden={section !== 'unbilled'} className="rate-setting unbilled-section">
        <label className="field-label">
          Unbilled Stays <Badge count={unbilledStays.length} />
        </label>
        <div style={hint}>Finished stays not billed yet. To bill a client's stays in one text, use Send Statement on their page in Clients.</div>
        {unbilledStays.length === 0 && <p className="empty" style={{ padding: '8px 0' }}>Nothing to bill right now.</p>}
        <div className="stay-history">
          {unbilledStays.map(s => <StayCard key={s.id} stay={s} />)}
        </div>
      </div>

      <div role="tabpanel" hidden={section !== 'awaiting'} className="rate-setting awaiting-payment-section">
        <label className="field-label">
          Awaiting Payment <Badge count={awaitingCount} />
        </label>
        {awaitingCount === 0 && <p className="empty" style={{ padding: '8px 0' }}>Nothing billed and awaiting payment right now.</p>}
        <div className="stay-history">
          {awaitingStatements.map(st => <StatementCard key={st.statementId} statement={st} />)}
          {awaitingPaymentStays.map(s => <StayCard key={s.id} stay={s} />)}
        </div>
      </div>

      <div role="tabpanel" hidden={section !== 'past'} className="rate-setting past-stays-section">
        <label className="field-label">Past Stays</label>
        <input className="search-input" placeholder="Search by owner or dog name..." value={search} onChange={e => setSearch(e.target.value)} />
        {filteredOwners.length === 0 && <p className="empty">No records found.</p>}
        <div className="dog-list">
          {filteredOwners.map(o => (
            <div key={o.ownerKey} className="dog-row" onClick={() => openClient(o.ownerKey)}>
              <div className="dog-row-left">
                <div className="dog-row-name">{o.ownerName}</div>
                <div className="dog-row-owner">{o.dogNames.join(', ')}</div>
              </div>
              <div className="dog-row-right">
                <span className="stay-count">{o.stays.length} stay{o.stays.length !== 1 ? 's' : ''}</span>
                <span className="chevron">›</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

// One statement awaiting payment: every stay on it, one total, and one
// Mark Paid that pays them all (one Payment Received text).
function StatementCard({ statement: st }) {
  const { markStatementPaid, sendingStatementKey, statementStatus, openClient } = useAdminData();
  const busy = sendingStatementKey === st.statementId;
  return (
    <div className="stay-card statement-card">
      <div className="stay-dates" style={{ justifyContent: 'space-between' }}>
        <span>Statement — {st.ownerName}</span>
        <button className="btn-secondary" style={{ padding: '4px 10px', fontSize: '0.78rem', flexShrink: 0 }} onClick={() => openClient(st.ownerKey)}>
          Client
        </button>
      </div>
      <div className="stay-meta">Sent {formatDate(st.billedAt?.slice(0, 10))} · {st.stays.length} stay{st.stays.length === 1 ? '' : 's'}</div>
      <div className="stay-meta" style={{ whiteSpace: 'pre-line', marginTop: 6 }}>{st.lines}</div>
      <div className="stay-meta" style={{ fontWeight: 600 }}>Total: ${formatMoney(st.total)}</div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
        <button
          className="btn-primary"
          style={{ padding: '4px 10px', fontSize: '0.78rem', background: '#7D9B76' }}
          disabled={busy}
          onClick={() => markStatementPaid(st)}
        >
          {busy ? 'Saving...' : 'Mark Paid'}
        </button>
        {statementStatus[st.statementId] && (
          <span className="field-error" style={{ fontSize: '0.78rem' }}>{statementStatus[st.statementId]}</span>
        )}
      </div>
    </div>
  );
}

// Resyncs every approved, upcoming stay's 3 calendar events - creates
// anything missing or deleted, refreshes the rest. Safe to click any time.
function CalendarResync() {
  const { api, applyDogs } = useAdminData();
  const [backfilling, setBackfilling] = useState(false);
  const [status, setStatus] = useState('');

  async function backfillCalendar() {
    setBackfilling(true);
    setStatus('');
    const { data, error } = await api.admin('backfillCalendarEvents');
    setBackfilling(false);
    if (error) {
      setStatus('Failed to sync. Please try again.');
      return;
    }
    applyDogs(data);
    setStatus(
      data.backfilledCount === 0
        ? 'Already up to date - nothing to add.'
        : `Added ${data.backfilledCount} stay${data.backfilledCount === 1 ? '' : 's'} to the calendar.`
    );
  }

  return (
    <div className="rate-setting calendar-backfill">
      <label className="field-label">Google Calendar</label>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button className="btn-secondary" style={{ padding: '6px 14px' }} disabled={backfilling} onClick={backfillCalendar}>
          {backfilling ? 'Adding…' : 'Add Existing Stays to Calendar'}
        </button>
      </div>
      <div style={hint}>
        {status || 'Resyncs approved, upcoming stays with the calendar - fixes anything missing or deleted. Safe to click any time.'}
      </div>
    </div>
  );
}
