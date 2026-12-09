import { useState } from 'react';
import { buildStatement, calcAge, formatDate, formatMoney } from '../calc';
import { useAdminData } from './AdminData';
import { RequestCard, StayCard } from './StayCards';

// Clients tab (Dec 9, 2026): search every owner by name, dog or phone,
// then open their page - contact info, dogs, Send Statement, every stay
// (the same stay cards as the Stays tab) and their signed waivers.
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
            {d.aggression_history === 'yes' && <div className="stay-flag">⚠ Aggression noted: {d.aggression_detail}</div>}
            {d.health_concerns === 'yes' && <div className="stay-flag">⚕ Health note: {d.health_detail}</div>}
          </div>
        ))}
      </div>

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
          <div style={{ fontSize: '0.75rem', color: '#6B7A8A', marginTop: 4 }}>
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
