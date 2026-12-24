import { useEffect, useState } from 'react';
import { formatDate, todayISO } from '../calc';
import { DEFAULT_BROADCAST_MESSAGE, FEEDBACK_STATUSES } from '../defaults';
import { useAdminData } from './AdminData';

// Updates tab (Dec 24, 2026 - was "Ideas, Bugs & Testers"): the change
// log on top, then the "Submit Idea" queue and the tester broadcast list,
// which used to open from buttons at the bottom of the admin panel.

const smallBtn = { padding: '4px 10px', fontSize: '0.78rem' };
const textInput = { flex: 1, padding: '6px 10px', border: '1.5px solid #3D3F42', borderRadius: 6, fontSize: '0.9rem' };

export default function UpdatesTab() {
  return (
    <>
      <h2 className="updates-title">Updates</h2>
      <ChangeLog />
      <IdeasAndBugs />
      <Testers />
    </>
  );
}

// Dated notes about what changed, newest first (Dec 24, 2026), saved in
// Supabase's change_log table through admin-data. Shown in a fixed-height
// box (about 20 lines) that scrolls inside itself.
function ChangeLog() {
  const { api } = useAdminData();
  const [entries, setEntries] = useState(null); // null = still loading
  const [loadError, setLoadError] = useState('');
  const [newDate, setNewDate] = useState(todayISO());
  const [newText, setNewText] = useState('');
  const [editing, setEditing] = useState(null); // {id, entryDate, text}
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    api.admin('listChangeLog').then(({ data, error: err }) => {
      if (!live) return;
      if (err) setLoadError("Couldn't load the change log.");
      else setEntries(data.changeLog || []);
    });
    return () => { live = false; };
  }, [api]);

  async function run(action, fields, after) {
    setBusy(true);
    setError('');
    const { data, error: err } = await api.admin(action, fields);
    setBusy(false);
    if (err) { setError(err); return; }
    setEntries(data.changeLog || []);
    after?.();
  }

  const addEntry = () => run('addChangeLog', { entryDate: newDate, text: newText }, () => { setNewText(''); setNewDate(todayISO()); });
  const saveEdit = () => run('editChangeLog', editing, () => setEditing(null));
  // Permanent, no confirmation step - same as deleting an idea.
  const deleteEntry = id => run('deleteChangeLog', { id });

  return (
    <div className="change-log-section">
      <h2>Change Log</h2>
      <div className="change-log-add">
        <input type="date" aria-label="Change date" value={newDate} onChange={e => setNewDate(e.target.value)} style={{ ...textInput, flex: '0 0 auto' }} />
        <textarea aria-label="What changed" rows={2} placeholder="What changed?" value={newText} onChange={e => setNewText(e.target.value)} style={{ ...textInput, width: '100%' }} />
        <button className="btn-primary" style={smallBtn} disabled={busy || !newText.trim() || !newDate} onClick={addEntry}>Add</button>
      </div>
      {error && <div className="field-error">{error}</div>}
      {loadError && <div className="field-error">{loadError}</div>}
      <div className="change-log-box scroll-box">
        {entries === null && !loadError && <p className="empty">Loading...</p>}
        {entries && entries.length === 0 && <p className="empty">No entries yet.</p>}
        {(entries || []).map(entry => (
          <div key={entry.id} className="change-log-entry">
            {editing?.id === entry.id ? (
              <div className="change-log-add">
                <input type="date" aria-label="Edit change date" value={editing.entryDate} onChange={e => setEditing({ ...editing, entryDate: e.target.value })} style={{ ...textInput, flex: '0 0 auto' }} />
                <textarea aria-label="Edit what changed" rows={2} value={editing.text} onChange={e => setEditing({ ...editing, text: e.target.value })} style={{ ...textInput, width: '100%' }} />
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn-primary" style={smallBtn} disabled={busy || !editing.text.trim() || !editing.entryDate} onClick={saveEdit}>Save</button>
                  <button className="btn-secondary" style={smallBtn} disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
                </div>
              </div>
            ) : (
              <>
                <span className="change-log-date">{formatDate(entry.entry_date)}</span>
                <span className="change-log-text">{entry.text}</span>
                <span className="change-log-actions">
                  <button className="link-btn" disabled={busy} onClick={() => setEditing({ id: entry.id, entryDate: entry.entry_date, text: entry.text })}>Edit</button>
                  <button className="link-btn link-btn--danger" disabled={busy} onClick={() => deleteEntry(entry.id)}>Delete</button>
                </span>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function IdeasAndBugs() {
  const { api, feedback, setFeedback } = useAdminData();
  const [updatingFeedbackId, setUpdatingFeedbackId] = useState(null);
  const openCount = feedback.filter(f => f.status === 'open').length;

  async function updateFeedbackStatus(id, status) {
    setUpdatingFeedbackId(id);
    const { data, error } = await api.feedback({ id, status });
    setUpdatingFeedbackId(null);
    if (error) return;
    setFeedback(list => list.map(f => (f.id === id ? data.feedback : f)));
  }

  // Permanent, no confirmation step - same as removing a tester.
  async function deleteFeedback(id) {
    setUpdatingFeedbackId(id);
    const { error } = await api.feedback({ id, action: 'delete' });
    setUpdatingFeedbackId(null);
    if (error) return;
    setFeedback(list => list.filter(f => f.id !== id));
  }

  return (
    <div className="ideas-section">
      <h2>Ideas &amp; Bugs</h2>
      <div className="admin-count">
        {feedback.length} submission{feedback.length !== 1 ? 's' : ''} · {openCount} open
      </div>
      {feedback.length === 0 && <p className="empty">Nothing submitted yet.</p>}
      <div className="stay-history ideas-box scroll-box">
        {feedback.map(f => (
          <div key={f.id} className="stay-card">
            <div className="stay-meta">{formatDate(f.created_at?.slice(0, 10))}</div>
            <div className="stay-notes" style={{ fontStyle: 'normal', marginTop: 6, whiteSpace: 'pre-wrap' }}>{f.message}</div>
            <div className="stay-meta" style={{ marginTop: 6 }}>
              {[f.name, f.contact].filter(Boolean).join(' · ')}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
              {FEEDBACK_STATUSES.map(({ key, label }) => (
                <button
                  key={key}
                  className={key === f.status ? 'btn-primary' : 'btn-secondary'}
                  style={smallBtn}
                  disabled={updatingFeedbackId === f.id || key === f.status}
                  onClick={() => updateFeedbackStatus(f.id, key)}
                >
                  {label}
                </button>
              ))}
              <button
                className="btn-secondary"
                style={{ ...smallBtn, color: '#C0392B', borderColor: '#C0392B' }}
                disabled={updatingFeedbackId === f.id}
                onClick={() => deleteFeedback(f.id)}
              >
                Delete
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Testers() {
  const { api, testers, setTesters, adminSettings, saveSettings, savingSettings } = useAdminData();
  const [newTesterName, setNewTesterName] = useState('');
  const [newTesterPhone, setNewTesterPhone] = useState('');
  const [testersError, setTestersError] = useState('');
  const [savingTester, setSavingTester] = useState(false);
  // The saved default comes from the admin-only settings read at sign-in
  // (null until it arrives, or until Save as Default sets a new one).
  const [savedDefault, setSavedDefault] = useState(null);
  const defaultMessage = savedDefault ?? (adminSettings?.defaultBroadcastMessage || DEFAULT_BROADCAST_MESSAGE);
  // null = show the saved default (and reset to it after every send).
  const [draft, setDraft] = useState(null);
  const broadcastMessage = draft ?? defaultMessage;
  const [broadcastStatus, setBroadcastStatus] = useState('idle'); // idle | sending | sent | error
  const [broadcastResult, setBroadcastResult] = useState(null);
  const [broadcastSaveStatus, setBroadcastSaveStatus] = useState('idle'); // idle | saving | saved
  const [settingsError, setSettingsError] = useState('');
  const activeCount = testers.filter(t => t.active).length;

  async function addTester() {
    setTestersError('');
    if (!newTesterName.trim() || !newTesterPhone.trim()) {
      setTestersError('Name and phone are both required');
      return;
    }
    setSavingTester(true);
    const { data, error } = await api.testers({ action: 'add', name: newTesterName.trim(), phone: newTesterPhone.trim() });
    setSavingTester(false);
    if (error) {
      setTestersError(data?.error || 'Failed to save. Please try again.');
      return;
    }
    setTesters(data.testers);
    setNewTesterName('');
    setNewTesterPhone('');
  }

  async function removeTester(id) {
    const { data, error } = await api.testers({ action: 'remove', id });
    if (!error) setTesters(data.testers);
  }

  async function sendBroadcast() {
    if (!broadcastMessage.trim()) return;
    setBroadcastStatus('sending');
    const { data, error } = await api.testers({ action: 'notify', message: broadcastMessage.trim() });
    if (error) {
      setBroadcastStatus('error');
      return;
    }
    setBroadcastResult(data);
    setBroadcastStatus('sent');
    setDraft(null);
  }

  // Saves the compose box as the new default - distinct from sending.
  async function saveBroadcastDefault() {
    setBroadcastSaveStatus('saving');
    setSettingsError('');
    const { data, error } = await saveSettings({ defaultBroadcastMessage: broadcastMessage });
    if (error) {
      setSettingsError(error);
      setBroadcastSaveStatus('idle');
      return;
    }
    setSavedDefault(data.defaultBroadcastMessage ?? DEFAULT_BROADCAST_MESSAGE);
    setBroadcastSaveStatus('saved');
  }

  return (
    <div className="testers-section">
      <h2>Testers</h2>

      <div className="rate-setting">
        <label className="field-label">Broadcast a Message</label>
        <div style={{ fontSize: '0.72rem', color: '#938A7E', marginBottom: 8 }}>
          Each active tester gets their own text starting "Hi [their name], " followed by
          whatever's below - a suggested starting point, fully editable before you send.
        </div>
        <textarea
          value={broadcastMessage}
          onChange={e => { setDraft(e.target.value); setBroadcastSaveStatus('idle'); }}
          rows={5}
          style={{ width: '100%', padding: '8px 10px', border: '1.5px solid #3D3F42', borderRadius: 6, fontSize: '0.85rem', fontFamily: 'inherit' }}
        />
        <div style={{ marginTop: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            className="btn-primary"
            style={{ padding: '6px 14px' }}
            disabled={!broadcastMessage.trim() || broadcastStatus === 'sending' || activeCount === 0}
            onClick={sendBroadcast}
          >
            {broadcastStatus === 'sending' ? 'Sending...' : `Send to ${activeCount} tester${activeCount !== 1 ? 's' : ''}`}
          </button>
          <button
            className="btn-secondary"
            style={{ padding: '6px 14px' }}
            disabled={!broadcastMessage.trim() || savingSettings}
            onClick={saveBroadcastDefault}
          >
            {broadcastSaveStatus === 'saving' ? 'Saving...' : 'Save as Default'}
          </button>
          {broadcastStatus === 'sent' && broadcastResult && (
            <span style={{ color: '#7D9B76', fontSize: '0.78rem' }}>
              ✓ Sent to {broadcastResult.sent}{broadcastResult.failed > 0 ? `, ${broadcastResult.failed} failed` : ''}
            </span>
          )}
          {broadcastStatus === 'error' && <span className="field-error">Failed to send. Please try again.</span>}
          {broadcastSaveStatus === 'saved' && <span style={{ color: '#7D9B76', fontSize: '0.78rem' }}>✓ Saved as default</span>}
          {settingsError && <span className="field-error">{settingsError}</span>}
        </div>
      </div>

      <div className="rate-setting">
        <label className="field-label">Tester List</label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
          {testers.map(t => (
            <div key={t.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: '0.85rem' }}>
              <span style={{ flex: 1 }}>{t.name} — {t.phone}</span>
              <button className="btn-secondary" style={smallBtn} onClick={() => removeTester(t.id)}>Remove</button>
            </div>
          ))}
          {testers.length === 0 && <p className="empty" style={{ padding: '8px 0' }}>No testers added yet.</p>}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input placeholder="Name" value={newTesterName} onChange={e => setNewTesterName(e.target.value)} style={{ ...textInput, minWidth: 100 }} />
          <input placeholder="(415) 555-0100" value={newTesterPhone} onChange={e => setNewTesterPhone(e.target.value)} style={{ ...textInput, minWidth: 130 }} />
          <button className="btn-secondary" style={{ padding: '6px 14px' }} disabled={savingTester} onClick={addTester}>Add</button>
        </div>
        {testersError && <div className="field-error" style={{ marginTop: 8 }}>{testersError}</div>}
      </div>
    </div>
  );
}
