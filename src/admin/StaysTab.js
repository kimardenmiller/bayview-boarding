import { useState } from 'react';
import { useAdminData } from './AdminData';
import { RequestCard, StayCard } from './StayCards';

// Stays tab: the calendar resync button, then one sub-tab per stay list
// (Requests, Unbilled, Awaiting Payment, Past Stays), each with a count.
// Every sub-tab stays mounted (just hidden), so an open card or an
// unsaved edit survives switching between them.

const hint = { fontSize: '0.75rem', color: '#6B7A8A', marginTop: 4 };

function Badge({ count }) {
  if (!count) return null;
  return <span className="feedback-badge" style={{ marginLeft: 6 }}>{count}</span>;
}

export default function StaysTab() {
  const { lists } = useAdminData();
  const { pendingRequests, unbilledStays, awaitingPaymentStays, pastStaysOwners } = lists;
  const [section, setSection] = useState('requests');
  const [search, setSearch] = useState('');
  // Past Stays opens an owner (not a dog).
  const [selectedOwnerPhone, setSelectedOwnerPhone] = useState(null);

  const filteredOwners = pastStaysOwners.filter(o =>
    o.ownerName?.toLowerCase().includes(search.toLowerCase()) ||
    o.dogNames.some(n => n.toLowerCase().includes(search.toLowerCase()))
  );
  const selectedOwner = pastStaysOwners.find(o => o.ownerPhone === selectedOwnerPhone) || null;

  if (selectedOwner) {
    return (
      <div className="owner-detail">
        <button className="back-btn" style={{ marginBottom: 12 }} onClick={() => setSelectedOwnerPhone(null)}>← All Owners</button>
        <h2>{selectedOwner.ownerName}</h2>
        <p className="admin-owner">{selectedOwner.dogNames.join(', ')}</p>
        <div className="stay-history">
          {selectedOwner.stays.map(s => <StayCard key={s.id} stay={s} />)}
        </div>
      </div>
    );
  }

  const sections = [
    { key: 'requests', label: 'Requests', count: pendingRequests.length },
    { key: 'unbilled', label: 'Unbilled', count: unbilledStays.length },
    { key: 'awaiting', label: 'Awaiting Payment', count: awaitingPaymentStays.length },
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

      <div role="tabpanel" hidden={section !== 'requests'} className="rate-setting requests-section">
        <label className="field-label">
          Requests <Badge count={pendingRequests.length} />
        </label>
        {pendingRequests.length === 0 && <p className="empty" style={{ padding: '8px 0' }}>No pending requests right now.</p>}
        <div className="stay-history">
          {pendingRequests.map(s => <RequestCard key={s.id} stay={s} />)}
        </div>
      </div>

      <div role="tabpanel" hidden={section !== 'unbilled'} className="rate-setting unbilled-section">
        <label className="field-label">
          Unbilled Stays <Badge count={unbilledStays.length} />
        </label>
        {unbilledStays.length === 0 && <p className="empty" style={{ padding: '8px 0' }}>Nothing to bill right now.</p>}
        <div className="stay-history">
          {unbilledStays.map(s => <StayCard key={s.id} stay={s} />)}
        </div>
      </div>

      <div role="tabpanel" hidden={section !== 'awaiting'} className="rate-setting awaiting-payment-section">
        <label className="field-label">
          Awaiting Payment <Badge count={awaitingPaymentStays.length} />
        </label>
        {awaitingPaymentStays.length === 0 && <p className="empty" style={{ padding: '8px 0' }}>Nothing billed and awaiting payment right now.</p>}
        <div className="stay-history">
          {awaitingPaymentStays.map(s => <StayCard key={s.id} stay={s} />)}
        </div>
      </div>

      <div role="tabpanel" hidden={section !== 'past'} className="rate-setting past-stays-section">
        <label className="field-label">Past Stays</label>
        <input className="search-input" placeholder="Search by owner or dog name..." value={search} onChange={e => setSearch(e.target.value)} />
        {filteredOwners.length === 0 && <p className="empty">No records found.</p>}
        <div className="dog-list">
          {filteredOwners.map((o, i) => (
            <div key={i} className="dog-row" onClick={() => setSelectedOwnerPhone(o.ownerPhone)}>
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
