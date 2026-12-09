import { useState } from 'react';
import { supabase } from './supabase';
import { formatDate, formatMoney, formatCancellationPolicy } from './calc';
import { DEFAULT_BROADCAST_MESSAGE, DEFAULT_SMS_FOOTER, DEFAULT_SMS_TEMPLATES, FEEDBACK_STATUSES } from './defaults';
import Field from './Field';
import aboutPhotoSrc from './aboutPhotoSrc';
import resizeImage from './resizeImage';
import { AdminDataProvider, useAdminData } from './admin/AdminData';
import { RequestCard, StayCard } from './admin/StayCards';

// The entire admin panel - split into its own lazy-loaded chunk (Sept
// 30, 2026, on request - code-splitting for mobile PageSpeed), since
// it's roughly half this app's total JS, fully password-gated, and
// used by exactly two people (Kim and Estee) - no regular visitor ever
// needs any of this code, yet it used to ship in everyone's initial
// bundle regardless. App.js loads this behind React.lazy() only once
// someone actually opens the nav menu's "Admin" item or lands on the
// bookmarked ?admin URL.

// The cancellation policy editor's 5 number fields, as input strings.
const POLICY_FIELDS = ['lateHours', 'lastMinuteHours', 'earlyFeePercent', 'lateFeePercent', 'lastMinuteFeePercent'];
function policyToStrings(policy) {
  return Object.fromEntries(POLICY_FIELDS.map(k => [k, String(policy[k])]));
}

// Sign-in only. Once the password checks out, everything else runs inside
// AdminDataProvider (src/admin/AdminData.js), which holds the stay data,
// the stay lists and the stay card actions every section shares.
export default function AdminView(props) {
  const { onClose } = props;
  const [pw, setPw] = useState('');
  const [error, setError] = useState('');
  const [initial, setInitial] = useState(null);
  // Fetched alongside sign-in (handlers attached here, as before) - a
  // failure only leaves that part empty, never blocks the panel.
  const [feedback, setFeedback] = useState([]);
  const [testers, setTesters] = useState([]);
  const [adminSettings, setAdminSettings] = useState(null);

  async function login() {
    setError('');
    const { data: result, error: fnError } = await supabase.functions.invoke('admin-data', {
      body: { password: pw },
    });
    if (fnError || !result?.dogs) {
      setError('Incorrect password');
      return;
    }
    supabase.functions.invoke('feedback', { body: { password: pw } }).then(({ data }) => {
      if (data && !data.error) setFeedback(data.feedback || []);
    }).catch(() => {});
    supabase.functions.invoke('testers', { body: { password: pw, action: 'list' } }).then(({ data }) => {
      if (data && !data.error) setTesters(data.testers || []);
    }).catch(() => {});
    // The admin-only settings read (password, no updates): the manager
    // phone numbers and the saved broadcast default only come from here.
    supabase.functions.invoke('settings', { body: { password: pw } }).then(({ data }) => {
      if (data && !data.error) setAdminSettings(data);
    }).catch(() => {});
    setInitial({ dogs: result.dogs, totalStays: result.totalStays || 0 });
  }

  if (!initial) {
    return (
      <div className="admin-overlay">
        <div className="admin-login">
          <h2>Admin Access</h2>
          <input type="password" placeholder="Password" value={pw} onChange={e => setPw(e.target.value)} onKeyDown={e => e.key === 'Enter' && login()} />
          {error && <div className="field-error">{error}</div>}
          <div className="step-actions">
            <button className="btn-secondary" onClick={onClose}>Cancel</button>
            <button className="btn-primary" onClick={login}>Sign In</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <AdminDataProvider
      pw={pw} initialDogs={initial.dogs} initialTotalStays={initial.totalStays} settings={props}
      feedback={feedback} setFeedback={setFeedback} testers={testers} setTesters={setTesters}
      adminSettings={adminSettings}
    >
      <AdminMain onClose={onClose} />
    </AdminDataProvider>
  );
}

function AdminMain({ onClose }) {
  const { pw, applyDogs, lists, settings, feedback, setFeedback, testers, setTesters, adminSettings } = useAdminData();
  const {
    rate, setRate, minimumStay, setMinimumStay, multiDogDiscount, setMultiDogDiscount,
    holidayUpcharge, setHolidayUpcharge, vets, setVets,
    packingList, setPackingList, aboutPhotos, setAboutPhotos,
    smsTemplates, setSmsTemplates, smsFooter, setSmsFooter,
    cancellationPolicy, setCancellationPolicy,
  } = settings;
  const [search, setSearch] = useState('');
  // Past Stays opens an owner (not a dog) - see pastStaysOwners below.
  const [selectedOwnerPhone, setSelectedOwnerPhone] = useState(null);
  const [editRate, setEditRate] = useState(rate);
  const [editMinimumStay, setEditMinimumStay] = useState(String(minimumStay));
  const [editMultiDogDiscount, setEditMultiDogDiscount] = useState(String(multiDogDiscount * 100));
  const [editHolidayUpcharge, setEditHolidayUpcharge] = useState(String(holidayUpcharge * 100));
  const [editVets, setEditVets] = useState(vets);
  const [newVetText, setNewVetText] = useState('');
  const [editPackingList, setEditPackingList] = useState(packingList);
  const [newPackingItemText, setNewPackingItemText] = useState('');
  // About page photos (Sept 21, 2026) - editAboutPhotos mirrors
  // editPackingList's pattern (reorder/alt-text edits are local until
  // "Save Photo Order" is clicked), but Upload/Remove are each their own
  // immediate, atomic server call (via the about-photos Edge Function,
  // not settings) since they touch actual Storage files, not just this
  // JSON array - see approveRequest/denyRequest above for the same
  // "destructive/creating actions are immediate" reasoning.
  const [editAboutPhotos, setEditAboutPhotos] = useState(aboutPhotos);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [deletingPhotoPath, setDeletingPhotoPath] = useState(null);
  const [photoActionError, setPhotoActionError] = useState('');
  const [editSms, setEditSms] = useState(smsTemplates);
  const [editPolicy, setEditPolicy] = useState(() => policyToStrings(cancellationPolicy));
  const [editSmsFooter, setEditSmsFooter] = useState(smsFooter);
  // Manager phone numbers (Sept 18, 2026) - unlike every other field
  // here, these are never in the public settings fetch (see
  // settings/index.ts's PUBLIC_COLUMNS vs ADMIN_COLUMNS split - a public
  // read must never leak a personal cell number to every site visitor),
  // so there's no App-level prop to seed from. Populated only once,
  // right at login, by a dedicated admin-authenticated settings read.
  // null = not edited yet: show what the admin settings read loaded.
  const [primaryPhoneDraft, setEditPrimaryManagerPhone] = useState(null);
  const [secondaryPhoneDraft, setEditSecondaryManagerPhone] = useState(null);
  const editPrimaryManagerPhone = primaryPhoneDraft ?? adminSettings?.primaryManagerPhone ?? '';
  const editSecondaryManagerPhone = secondaryPhoneDraft ?? adminSettings?.secondaryManagerPhone ?? '';
  // The tester broadcast's saved default text (Sept 19, 2026) - same
  // admin-only pattern as the manager phone numbers just above: only ever
  // populated by the admin-authenticated settings read at login, never
  // the public fetch. broadcastMessage (below) is seeded from this once
  // login's fetch resolves, and resets to THIS (not the hardcoded
  // DEFAULT_BROADCAST_MESSAGE constant) after every send, so a saved
  // customization actually sticks instead of reverting.
  const [savedBroadcastDefault, setEditDefaultBroadcastMessage] = useState(null);
  const editDefaultBroadcastMessage = savedBroadcastDefault ?? (adminSettings?.defaultBroadcastMessage || DEFAULT_BROADCAST_MESSAGE);
  const [broadcastSaveStatus, setBroadcastSaveStatus] = useState('idle'); // idle | saving | saved
  const [settingsError, setSettingsError] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  // One-time "add existing stays to the calendar" utility (Sept 25,
  // 2026, on request) - a plain button rather than something that runs
  // automatically, since it's a catch-up action, not a recurring one;
  // safe to click more than once (admin-data's backfillCalendarEvents
  // action only ever touches stays missing at least one of the 3
  // calendar event ids - see admin-data's backfillCalendarEvents).
  const [backfillingCalendar, setBackfillingCalendar] = useState(false);
  const [backfillCalendarStatus, setBackfillCalendarStatus] = useState('');
  // "Submit Idea" queue - fetched alongside the dog list at login, shown
  // as its own sub-view (see showFeedback) rather than mixed into the dog
  // list, since it's a different kind of thing to triage.
  const [showFeedback, setShowFeedback] = useState(false);
  const [updatingFeedbackId, setUpdatingFeedbackId] = useState(null);
  // Tester broadcast list - fetched alongside the dog list at login, its
  // own sub-view like feedback (see showTesters). No public read at all
  // (unlike settings/feedback) - a tester's phone number is contact info.
  const [showTesters, setShowTesters] = useState(false);
  const [newTesterName, setNewTesterName] = useState('');
  const [newTesterPhone, setNewTesterPhone] = useState('');
  const [testersError, setTestersError] = useState('');
  const [savingTester, setSavingTester] = useState(false);
  // null = show the saved default (reset to it after every send).
  const [broadcastDraft, setBroadcastMessage] = useState(null);
  const broadcastMessage = broadcastDraft ?? editDefaultBroadcastMessage;
  const [broadcastStatus, setBroadcastStatus] = useState('idle'); // idle | sending | sent | error
  const [broadcastResult, setBroadcastResult] = useState(null);


  // Shared save path for every settings field below - persists to
  // Supabase (see supabase/functions/settings/index.ts) and syncs the
  // whole app's live state so the change takes effect immediately,
  // rather than only on next reload.
  async function saveSettings(updates) {
    setSettingsError('');
    setSavingSettings(true);
    const { data, error: fnError } = await supabase.functions.invoke('settings', {
      body: { password: pw, updates },
    });
    setSavingSettings(false);
    if (fnError || !data || data.error) {
      setSettingsError(data?.error || 'Failed to save. Please try again.');
      return false;
    }
    setRate(data.dayRate);
    setMinimumStay(data.minimumStay);
    setMultiDogDiscount(data.multiDogDiscount);
    setHolidayUpcharge(data.holidayUpcharge);
    setVets(data.vets);
    setEditRate(data.dayRate);
    setEditMinimumStay(String(data.minimumStay));
    setEditMultiDogDiscount(String(data.multiDogDiscount * 100));
    setEditHolidayUpcharge(String(data.holidayUpcharge * 100));
    setEditVets(data.vets);
    if (data.packingList) {
      setPackingList(data.packingList);
      setEditPackingList(data.packingList);
    }
    // Array.isArray, not a truthy check - an empty photo list is valid
    // (see App's own public-fetch handling above), and `updates` is the
    // only reliable signal this write actually touched aboutPhotos at
    // all (unlike packingList above, [] is still truthy in JS, so a
    // plain `if (data.aboutPhotos)` would technically also work here,
    // but this stays consistent with the primaryManagerPhone/
    // defaultBroadcastMessage pattern below of checking what was
    // actually sent, not just what came back).
    if (updates.aboutPhotos !== undefined && Array.isArray(data.aboutPhotos)) {
      setAboutPhotos(data.aboutPhotos);
      setEditAboutPhotos(data.aboutPhotos);
    }
    if (data.cancellationPolicy) {
      setCancellationPolicy(data.cancellationPolicy);
      setEditPolicy(policyToStrings(data.cancellationPolicy));
    }
    if (data.smsConfirmation || data.smsReminder || data.smsBilling || data.smsPickupReminder || data.smsRequestReceived || data.smsDenied || data.smsPaid) {
      const next = {
        confirmation: data.smsConfirmation ?? smsTemplates.confirmation,
        reminder: data.smsReminder ?? smsTemplates.reminder,
        billing: data.smsBilling ?? smsTemplates.billing,
        pickupReminder: data.smsPickupReminder ?? smsTemplates.pickupReminder,
        pickupSoon: data.smsPickupSoon ?? smsTemplates.pickupSoon,
        requestReceived: data.smsRequestReceived ?? smsTemplates.requestReceived,
        denied: data.smsDenied ?? smsTemplates.denied,
        paid: data.smsPaid ?? smsTemplates.paid,
        cancelled: data.smsCancelled ?? smsTemplates.cancelled,
        cancellationFee: data.smsCancellationFee ?? smsTemplates.cancellationFee,
      };
      setSmsTemplates(next);
      setEditSms(next);
    }
    if (data.smsFooter) {
      setSmsFooter(data.smsFooter);
      setEditSmsFooter(data.smsFooter);
    }
    // primaryManagerPhone/secondaryManagerPhone only come back on a
    // write that actually touched them (a write is always the full
    // admin shape - see settings/index.ts - but a blank saved value
    // would be `''`, which the write API still returns, just never
    // treated as "no manager numbers in this response" the way
    // `data.smsFooter` truthy-checks above would wrongly do for an
    // intentionally-cleared field).
    if (updates.primaryManagerPhone !== undefined) setEditPrimaryManagerPhone(data.primaryManagerPhone ?? '');
    if (updates.secondaryManagerPhone !== undefined) setEditSecondaryManagerPhone(data.secondaryManagerPhone ?? '');
    if (updates.defaultBroadcastMessage !== undefined) {
      setEditDefaultBroadcastMessage(data.defaultBroadcastMessage ?? DEFAULT_BROADCAST_MESSAGE);
    }
    return true;
  }

  function addVet() {
    const name = newVetText.trim();
    if (!name) return;
    setEditVets(v => [...v, name]);
    setNewVetText('');
  }

  function removeVet(index) {
    setEditVets(v => v.filter((_, i) => i !== index));
  }

  function addPackingItem() {
    const item = newPackingItemText.trim();
    if (!item) return;
    setEditPackingList(l => [...l, item]);
    setNewPackingItemText('');
  }

  function removePackingItem(index) {
    setEditPackingList(l => l.filter((_, i) => i !== index));
  }

  // In-place text edit, plus Up/Down reordering (Sept 19, 2026, on
  // request) - previously the only way to change an item's wording or
  // position was Remove + re-Add at the end, losing its original spot
  // in the list.
  function editPackingItem(index, value) {
    setEditPackingList(l => l.map((item, i) => (i === index ? value : item)));
  }

  function movePackingItem(index, direction) {
    setEditPackingList(l => {
      const target = index + direction;
      if (target < 0 || target >= l.length) return l;
      const next = [...l];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  // About page photos (Sept 21, 2026) - editAlt/movePhoto are local-only,
  // same as packing list's editPackingItem/movePackingItem (persisted
  // only once "Save Photo Order" is clicked). uploadPhoto/removePhoto are
  // each their own immediate server call instead (see the state
  // declarations above for why) - both hit the about-photos Edge
  // Function, not settings, since they touch actual Storage files.
  function editPhotoAlt(index, value) {
    setEditAboutPhotos(list => list.map((p, i) => (i === index ? { ...p, alt: value } : p)));
  }

  function movePhoto(index, direction) {
    setEditAboutPhotos(list => {
      const target = index + direction;
      if (target < 0 || target >= list.length) return list;
      const next = [...list];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  async function uploadPhoto(file) {
    if (!file) return;
    setUploadingPhoto(true);
    setPhotoActionError('');
    const form = new FormData();
    form.append('password', pw);
    // Shrunk first (Nov 3, 2026) - full-size phone photos here are what
    // used up Supabase's bandwidth quota. See resizeImage.
    form.append('file', await resizeImage(file));
    const { data, error: fnError } = await supabase.functions.invoke('about-photos', { body: form });
    setUploadingPhoto(false);
    if (fnError || data?.error) {
      setPhotoActionError(data?.error || 'Failed to upload. Please try again.');
      return;
    }
    setAboutPhotos(data.aboutPhotos);
    setEditAboutPhotos(data.aboutPhotos);
  }

  async function removePhoto(path) {
    setDeletingPhotoPath(path);
    setPhotoActionError('');
    const { data, error: fnError } = await supabase.functions.invoke('about-photos', {
      body: { password: pw, action: 'delete', path },
    });
    setDeletingPhotoPath(null);
    if (fnError || data?.error) {
      setPhotoActionError(data?.error || 'Failed to remove. Please try again.');
      return;
    }
    setAboutPhotos(data.aboutPhotos);
    setEditAboutPhotos(data.aboutPhotos);
  }

  async function updateFeedbackStatus(id, status) {
    setUpdatingFeedbackId(id);
    const { data, error: fnError } = await supabase.functions.invoke('feedback', {
      body: { password: pw, id, status },
    });
    setUpdatingFeedbackId(null);
    if (fnError || data?.error) return;
    setFeedback(list => list.map(f => (f.id === id ? data.feedback : f)));
  }

  // Permanent, no confirmation step (Sept 18, 2026) - same pattern as
  // testers' own "remove" elsewhere in this admin panel.
  async function deleteFeedback(id) {
    setUpdatingFeedbackId(id);
    const { data, error: fnError } = await supabase.functions.invoke('feedback', {
      body: { password: pw, id, action: 'delete' },
    });
    setUpdatingFeedbackId(null);
    if (fnError || data?.error) return;
    setFeedback(list => list.filter(f => f.id !== id));
  }

  async function addTester() {
    setTestersError('');
    if (!newTesterName.trim() || !newTesterPhone.trim()) {
      setTestersError('Name and phone are both required');
      return;
    }
    setSavingTester(true);
    const { data, error: fnError } = await supabase.functions.invoke('testers', {
      body: { password: pw, action: 'add', name: newTesterName.trim(), phone: newTesterPhone.trim() },
    });
    setSavingTester(false);
    if (fnError || data?.error) {
      setTestersError(data?.error || 'Failed to save. Please try again.');
      return;
    }
    setTesters(data.testers);
    setNewTesterName('');
    setNewTesterPhone('');
  }

  async function removeTester(id) {
    const { data, error: fnError } = await supabase.functions.invoke('testers', {
      body: { password: pw, action: 'remove', id },
    });
    if (!fnError && !data?.error) setTesters(data.testers);
  }

  async function sendBroadcast() {
    if (!broadcastMessage.trim()) return;
    setBroadcastStatus('sending');
    const { data, error: fnError } = await supabase.functions.invoke('testers', {
      body: { password: pw, action: 'notify', message: broadcastMessage.trim() },
    });
    if (fnError || data?.error) {
      setBroadcastStatus('error');
      return;
    }
    setBroadcastResult(data);
    setBroadcastStatus('sent');
    // Reset to the saved default rather than leaving it blank - it's
    // meant to be a reusable starting point, ready for next time. Uses
    // whatever's actually saved (editDefaultBroadcastMessage), not the
    // hardcoded DEFAULT_BROADCAST_MESSAGE constant, so a customized
    // default actually sticks across sends (Sept 19, 2026).
    setBroadcastMessage(null);
  }

  // Persists whatever's currently in the compose box as the new default
  // (Sept 19, 2026, on request) - distinct from sendBroadcast, which
  // sends but never saves. Reuses the shared saveSettings path/error
  // state, same as every other settings field.
  async function saveBroadcastDefault() {
    setBroadcastSaveStatus('saving');
    const ok = await saveSettings({ defaultBroadcastMessage: broadcastMessage });
    setBroadcastSaveStatus(ok ? 'saved' : 'idle');
  }

  // Resyncs every approved, upcoming stay's calendar events (Sept 25-26,
  // 2026, on request - "can we update the calendar with existing
  // stays?", then "does not seem to be working" once a stay with a
  // stale/wrong-format event turned out to need more than just filling
  // in what was missing). Safe to click any time, not just once:
  // creates whatever's actually missing (including an event deleted
  // directly in Google Calendar - see admin-data's syncStayCalendarEvent
  // "not-found" handling), and refreshes everything else in place.
  // Best-effort like everything else calendar-related - a failure here
  // just means try again later, never an error the admin has to do
  // anything about.
  async function backfillCalendar() {
    setBackfillingCalendar(true);
    setBackfillCalendarStatus('');
    const { data, error: fnError } = await supabase.functions.invoke('admin-data', {
      body: { password: pw, action: 'backfillCalendarEvents' },
    });
    setBackfillingCalendar(false);
    if (fnError || data?.error) {
      setBackfillCalendarStatus('Failed to sync. Please try again.');
      return;
    }
    applyDogs(data);
    setBackfillCalendarStatus(
      data.backfilledCount === 0
        ? 'Already up to date - nothing to add.'
        : `Added ${data.backfilledCount} stay${data.backfilledCount === 1 ? '' : 's'} to the calendar.`
    );
  }

  const feedbackOpenCount = feedback.filter(f => f.status === 'open').length;

  const { pendingRequests, unbilledStays, awaitingPaymentStays, pastStaysOwners } = lists;
  const filteredOwners = pastStaysOwners.filter(o =>
    o.ownerName?.toLowerCase().includes(search.toLowerCase()) ||
    o.dogNames.some(n => n.toLowerCase().includes(search.toLowerCase()))
  );
  const selectedOwner = pastStaysOwners.find(o => o.ownerPhone === selectedOwnerPhone) || null;

  if (showFeedback) {
    return (
      <div className="admin-overlay">
        <div className="admin-panel">
          <div className="admin-header">
            <button className="back-btn" onClick={() => setShowFeedback(false)}>← Admin</button>
            <button className="close-btn" onClick={onClose}>✕</button>
          </div>
          <h2>Ideas &amp; Bugs</h2>
          <div className="admin-count">
            {feedback.length} submission{feedback.length !== 1 ? 's' : ''} · {feedbackOpenCount} open
          </div>
          {feedback.length === 0 && <p className="empty">Nothing submitted yet.</p>}
          <div className="stay-history">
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
                      style={{ padding: '4px 10px', fontSize: '0.78rem' }}
                      disabled={updatingFeedbackId === f.id || key === f.status}
                      onClick={() => updateFeedbackStatus(f.id, key)}
                    >
                      {label}
                    </button>
                  ))}
                  <button
                    className="btn-secondary"
                    style={{ padding: '4px 10px', fontSize: '0.78rem', color: '#C0392B', borderColor: '#C0392B' }}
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
      </div>
    );
  }

  if (showTesters) {
    return (
      <div className="admin-overlay">
        <div className="admin-panel">
          <div className="admin-header">
            <button className="back-btn" onClick={() => setShowTesters(false)}>← Admin</button>
            <button className="close-btn" onClick={onClose}>✕</button>
          </div>
          <h2>Testers</h2>

          <div className="rate-setting">
            <label className="field-label">Broadcast a Message</label>
            <div style={{ fontSize: '0.72rem', color: '#6B7A8A', marginBottom: 8 }}>
              Each active tester gets their own text starting "Hi [their name], " followed by
              whatever's below - a suggested starting point, fully editable before you send.
            </div>
            <textarea
              value={broadcastMessage}
              onChange={e => { setBroadcastMessage(e.target.value); setBroadcastSaveStatus('idle'); }}
              rows={5}
              style={{ width: '100%', padding: '8px 10px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.85rem', fontFamily: 'inherit' }}
            />
            <div style={{ marginTop: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                className="btn-primary"
                style={{ padding: '6px 14px' }}
                disabled={!broadcastMessage.trim() || broadcastStatus === 'sending' || testers.filter(t => t.active).length === 0}
                onClick={sendBroadcast}
              >
                {broadcastStatus === 'sending' ? 'Sending...' : `Send to ${testers.filter(t => t.active).length} tester${testers.filter(t => t.active).length !== 1 ? 's' : ''}`}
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
              {broadcastSaveStatus === 'saved' && (
                <span style={{ color: '#7D9B76', fontSize: '0.78rem' }}>✓ Saved as default</span>
              )}
              {settingsError && <span className="field-error">{settingsError}</span>}
            </div>
          </div>

          <div className="rate-setting">
            <label className="field-label">Tester List</label>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
              {testers.map(t => (
                <div key={t.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: '0.85rem' }}>
                  <span style={{ flex: 1 }}>{t.name} — {t.phone}</span>
                  <button className="btn-secondary" style={{ padding: '4px 10px', fontSize: '0.78rem' }} onClick={() => removeTester(t.id)}>Remove</button>
                </div>
              ))}
              {testers.length === 0 && <p className="empty" style={{ padding: '8px 0' }}>No testers added yet.</p>}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                placeholder="Name"
                value={newTesterName}
                onChange={e => setNewTesterName(e.target.value)}
                style={{ flex: 1, minWidth: 100, padding: '6px 10px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.9rem' }}
              />
              <input
                placeholder="(415) 555-0100"
                value={newTesterPhone}
                onChange={e => setNewTesterPhone(e.target.value)}
                style={{ flex: 1, minWidth: 130, padding: '6px 10px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.9rem' }}
              />
              <button className="btn-secondary" style={{ padding: '6px 14px' }} disabled={savingTester} onClick={addTester}>Add</button>
            </div>
            {testersError && <div className="field-error" style={{ marginTop: 8 }}>{testersError}</div>}
          </div>
        </div>
      </div>
    );
  }

  if (selectedOwner) {
    // Past Stays opens an owner, not a dog (Sept 18, 2026) - stays are
    // rendered with the same shared card as Unbilled Stays (see
    // renderStayCard above), so "resend" is really just sendBill again:
    // any correction is saved and billed_at is stamped fresh.
    return (
      <div className="admin-overlay">
        <div className="admin-panel">
          <div className="admin-header">
            <button className="back-btn" onClick={() => setSelectedOwnerPhone(null)}>← All Owners</button>
            <button className="close-btn" onClick={onClose}>✕</button>
          </div>
          <h2>{selectedOwner.ownerName}</h2>
          <p className="admin-owner">{selectedOwner.dogNames.join(', ')}</p>
          <div className="stay-history">
            {selectedOwner.stays.map(s => <StayCard key={s.id} stay={s} />)}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-overlay">
      <div className="admin-panel">
        <div className="admin-header">
          <h2>Bayview Boarding — Admin</h2>
          <button className="close-btn" onClick={onClose}>✕</button>
        </div>

        <div className="rate-setting requests-section">
          <label className="field-label">
            Requests {pendingRequests.length > 0 && <span className="feedback-badge" style={{ marginLeft: 6 }}>{pendingRequests.length}</span>}
          </label>
          {pendingRequests.length === 0 && <p className="empty" style={{ padding: '8px 0' }}>No pending requests right now.</p>}
          <div className="stay-history">
            {pendingRequests.map(s => <RequestCard key={s.id} stay={s} />)}
          </div>
        </div>

        <div className="rate-setting unbilled-section">
          <label className="field-label">
            Unbilled Stays {unbilledStays.length > 0 && <span className="feedback-badge" style={{ marginLeft: 6 }}>{unbilledStays.length}</span>}
          </label>
          {unbilledStays.length === 0 && <p className="empty" style={{ padding: '8px 0' }}>Nothing to bill right now.</p>}
          <div className="stay-history">
            {unbilledStays.map(s => <StayCard key={s.id} stay={s} />)}
          </div>
        </div>

        <div className="rate-setting awaiting-payment-section">
          <label className="field-label">
            Awaiting Payment {awaitingPaymentStays.length > 0 && <span className="feedback-badge" style={{ marginLeft: 6 }}>{awaitingPaymentStays.length}</span>}
          </label>
          {awaitingPaymentStays.length === 0 && <p className="empty" style={{ padding: '8px 0' }}>Nothing billed and awaiting payment right now.</p>}
          <div className="stay-history">
            {awaitingPaymentStays.map(s => <StayCard key={s.id} stay={s} />)}
          </div>
        </div>

        <div className="rate-setting past-stays-section">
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

        <h3 className="admin-section-header">Site Settings</h3>

        <div className="rate-setting calendar-backfill">
          <label className="field-label">Google Calendar</label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button className="btn-secondary" style={{ padding: '6px 14px' }} disabled={backfillingCalendar} onClick={backfillCalendar}>
              {backfillingCalendar ? 'Adding…' : 'Add Existing Stays to Calendar'}
            </button>
          </div>
          <div style={{ fontSize: '0.75rem', color: '#6B7A8A', marginTop: 4 }}>
            {backfillCalendarStatus || 'Resyncs approved, upcoming stays with the calendar - fixes anything missing or deleted. Safe to click any time.'}
          </div>
        </div>

        <div className="rate-setting day-rate-editor">
          <label className="field-label">Day Rate (per 24 hours)</label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span>$</span>
            <input type="number" value={editRate} onChange={e => setEditRate(e.target.value)} style={{ width: 80, padding: '6px 10px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.95rem' }} />
            <button className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings} onClick={() => saveSettings({ dayRate: Number(editRate) })}>Save</button>
          </div>
          <div style={{ fontSize: '0.75rem', color: '#6B7A8A', marginTop: 4 }}>Billed by the fraction of a day · Current rate: ${formatMoney(rate)}/day</div>
        </div>

        <div className="rate-setting minimum-stay-editor">
          <label className="field-label">Minimum Stay (days)</label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input type="number" value={editMinimumStay} onChange={e => setEditMinimumStay(e.target.value)} style={{ width: 80, padding: '6px 10px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.95rem' }} />
            <button className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings} onClick={() => saveSettings({ minimumStay: Number(editMinimumStay) })}>Save</button>
          </div>
          <div style={{ fontSize: '0.75rem', color: '#6B7A8A', marginTop: 4 }}>The shortest a stay is ever billed as, even for a same-day drop-in · Current: {minimumStay}-day minimum</div>
        </div>

        <div className="rate-setting discount-editor">
          <label className="field-label">2nd+ Dog Discount</label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input type="number" value={editMultiDogDiscount} onChange={e => setEditMultiDogDiscount(e.target.value)} style={{ width: 80, padding: '6px 10px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.95rem' }} />
            <span>%</span>
            <button className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings} onClick={() => saveSettings({ multiDogDiscount: Number(editMultiDogDiscount) / 100 })}>Save</button>
          </div>
          <div style={{ fontSize: '0.75rem', color: '#6B7A8A', marginTop: 4 }}>Off each additional dog's nightly rate · Current: {multiDogDiscount * 100}%</div>
        </div>

        <div className="rate-setting holiday-editor">
          <label className="field-label">Holiday Upcharge</label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input type="number" value={editHolidayUpcharge} onChange={e => setEditHolidayUpcharge(e.target.value)} style={{ width: 80, padding: '6px 10px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.95rem' }} />
            <span>%</span>
            <button className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings} onClick={() => saveSettings({ holidayUpcharge: Number(editHolidayUpcharge) / 100 })}>Save</button>
          </div>
          <div style={{ fontSize: '0.75rem', color: '#6B7A8A', marginTop: 4 }}>On holiday nights (New Year's, MLK, Ski Week, etc.) · Current: {holidayUpcharge * 100}%</div>
        </div>

        {/* Client portal cancellation policy (Oct 29, 2026) - exactly 3
            tiers, counted back from drop-off; the fee is a % of the stay's
            estimate. Always the current policy, applied when the client
            cancels (no per-stay snapshot). */}
        <div className="rate-setting cancellation-policy-editor">
          <label className="field-label">Cancellation Policy</label>
          {[
            { label: 'More than', hoursKey: 'lateHours', feeKey: 'earlyFeePercent' },
            { label: 'Within', hoursKey: 'lateHours', feeKey: 'lateFeePercent' },
            { label: 'Within', hoursKey: 'lastMinuteHours', feeKey: 'lastMinuteFeePercent' },
          ].map(({ label, hoursKey, feeKey }, i) => (
            <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
              <span style={{ width: 70 }}>{label}</span>
              <input
                type="number" aria-label={`Tier ${i + 1} hours`}
                value={editPolicy[hoursKey]}
                onChange={e => setEditPolicy(p => ({ ...p, [hoursKey]: e.target.value }))}
                style={{ width: 70, padding: '6px 10px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.95rem' }}
              />
              <span>hours before drop-off:</span>
              <input
                type="number" aria-label={`Tier ${i + 1} fee percent`}
                value={editPolicy[feeKey]}
                onChange={e => setEditPolicy(p => ({ ...p, [feeKey]: e.target.value }))}
                style={{ width: 70, padding: '6px 10px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.95rem' }}
              />
              <span>% fee</span>
            </div>
          ))}
          <button
            className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings}
            onClick={() => saveSettings({ cancellationPolicy: Object.fromEntries(POLICY_FIELDS.map(k => [k, Number(editPolicy[k])])) })}
          >
            Save Cancellation Policy
          </button>
          <div style={{ fontSize: '0.75rem', color: '#6B7A8A', marginTop: 4 }}>
            Fee is a % of the stay's estimate. A pending request can always be withdrawn free. Current: {formatCancellationPolicy(cancellationPolicy)}
          </div>
        </div>

        <div className="rate-setting vet-editor">
          <label className="field-label">Vet Clinics (booking form dropdown)</label>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
            {editVets.map((v, i) => (
              <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: '0.85rem' }}>
                <span style={{ flex: 1 }}>{v}</span>
                <button className="btn-secondary" style={{ padding: '4px 10px', fontSize: '0.78rem' }} onClick={() => removeVet(i)}>Remove</button>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              placeholder="Clinic Name — (415) 555-0100"
              value={newVetText}
              onChange={e => setNewVetText(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && addVet()}
              style={{ flex: 1, padding: '6px 10px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.9rem' }}
            />
            <button className="btn-secondary" style={{ padding: '6px 14px' }} onClick={addVet}>Add</button>
          </div>
          <div style={{ marginTop: 8 }}>
            <button className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings} onClick={() => saveSettings({ vets: editVets })}>Save Vet List</button>
          </div>
        </div>

        <div className="rate-setting packing-editor">
          <label className="field-label">Packing List (shown in reminder texts)</label>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
            {editPackingList.map((item, i) => (
              <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: '0.85rem' }}>
                <input
                  aria-label={`Packing list item ${i + 1}`}
                  value={item}
                  onChange={e => editPackingItem(i, e.target.value)}
                  style={{ flex: 1, padding: '4px 8px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.85rem', fontFamily: 'inherit' }}
                />
                <button
                  className="btn-secondary"
                  aria-label={`Move item ${i + 1} up`}
                  style={{ padding: '4px 8px', fontSize: '0.78rem' }}
                  disabled={i === 0}
                  onClick={() => movePackingItem(i, -1)}
                >
                  ↑
                </button>
                <button
                  className="btn-secondary"
                  aria-label={`Move item ${i + 1} down`}
                  style={{ padding: '4px 8px', fontSize: '0.78rem' }}
                  disabled={i === editPackingList.length - 1}
                  onClick={() => movePackingItem(i, 1)}
                >
                  ↓
                </button>
                <button className="btn-secondary" style={{ padding: '4px 10px', fontSize: '0.78rem' }} onClick={() => removePackingItem(i)}>Remove</button>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              placeholder="Item to bring"
              value={newPackingItemText}
              onChange={e => setNewPackingItemText(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && addPackingItem()}
              style={{ flex: 1, padding: '6px 10px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.9rem' }}
            />
            <button className="btn-secondary" style={{ padding: '6px 14px' }} onClick={addPackingItem}>Add</button>
          </div>
          <div style={{ marginTop: 8 }}>
            <button className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings} onClick={() => saveSettings({ packingList: editPackingList })}>Save Packing List</button>
          </div>
        </div>

        <div className="rate-setting about-photos-editor">
          <label className="field-label">About Photos (shown on the home page)</label>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
            {editAboutPhotos.map((p, i) => (
              <div key={p.path || p.src || i} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: '0.85rem' }}>
                <img
                  src={aboutPhotoSrc(p)}
                  alt={p.alt}
                  style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 6, flexShrink: 0 }}
                />
                <input
                  aria-label={`Photo ${i + 1} alt text`}
                  placeholder="Alt text"
                  value={p.alt}
                  onChange={e => editPhotoAlt(i, e.target.value)}
                  style={{ flex: 1, padding: '4px 8px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.85rem', fontFamily: 'inherit' }}
                />
                <button
                  className="btn-secondary"
                  aria-label={`Move photo ${i + 1} up`}
                  style={{ padding: '4px 8px', fontSize: '0.78rem' }}
                  disabled={i === 0}
                  onClick={() => movePhoto(i, -1)}
                >
                  ↑
                </button>
                <button
                  className="btn-secondary"
                  aria-label={`Move photo ${i + 1} down`}
                  style={{ padding: '4px 8px', fontSize: '0.78rem' }}
                  disabled={i === editAboutPhotos.length - 1}
                  onClick={() => movePhoto(i, 1)}
                >
                  ↓
                </button>
                <button
                  className="btn-secondary"
                  style={{ padding: '4px 10px', fontSize: '0.78rem' }}
                  disabled={!p.path || deletingPhotoPath === p.path}
                  onClick={() => removePhoto(p.path)}
                >
                  {deletingPhotoPath === p.path ? 'Removing...' : 'Remove'}
                </button>
              </div>
            ))}
            {editAboutPhotos.length === 0 && <p className="empty" style={{ padding: '8px 0' }}>No photos yet.</p>}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              type="file"
              accept="image/*"
              aria-label="Upload a photo"
              disabled={uploadingPhoto}
              onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; uploadPhoto(file); }}
            />
            {uploadingPhoto && <span style={{ fontSize: '0.78rem', color: '#6B7A8A' }}>Uploading...</span>}
          </div>
          {photoActionError && <div className="field-error" style={{ marginTop: 6 }}>{photoActionError}</div>}
          <div style={{ marginTop: 8 }}>
            <button className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings} onClick={() => saveSettings({ aboutPhotos: editAboutPhotos })}>Save Photo Order</button>
          </div>
        </div>

        <div className="rate-setting sms-editor">
          <label className="field-label">SMS Message Templates</label>
          <div style={{ fontSize: '0.72rem', color: '#6B7A8A', marginBottom: 10 }}>
            Placeholders: {'{firstName} {dogName} {dogVerb} {dropDate} {dropTime} {pickDate} {pickTime} {estimatedCost} {finalCost} {billingBreakdown} {packingList} {primaryManagerPhone} {secondaryManagerPhone} {denialReason} (Booking Declined only) {cancellationFeeNote} (Stay Cancelled only)'}
          </div>

          <div className="text-footer-editor" style={{ marginBottom: 12 }}>
            <div style={{ fontSize: '0.8rem', fontWeight: 500, color: '#2C3E50', marginBottom: 4 }}>Text Message Footer</div>
            <div style={{ fontSize: '0.72rem', color: '#6B7A8A', marginBottom: 4 }}>
              Appended once, automatically, to the end of every outbound text below - not stored in each one separately.
            </div>
            <textarea
              value={editSmsFooter}
              onChange={e => setEditSmsFooter(e.target.value)}
              rows={2}
              style={{ width: '100%', padding: '8px 10px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.82rem', fontFamily: 'inherit' }}
            />
            <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
              <button
                className="btn-primary"
                style={{ padding: '6px 14px' }}
                disabled={savingSettings}
                onClick={() => saveSettings({ smsFooter: editSmsFooter })}
              >
                Save Footer Text
              </button>
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: '6px 14px' }}
                onClick={() => setEditSmsFooter(DEFAULT_SMS_FOOTER)}
              >
                Reset to Default
              </button>
            </div>
          </div>

          <div className="manager-phones-editor" style={{ marginBottom: 12 }}>
            <div style={{ fontSize: '0.8rem', fontWeight: 500, color: '#2C3E50', marginBottom: 4 }}>Manager Phone Numbers</div>
            <div style={{ fontSize: '0.72rem', color: '#6B7A8A', marginBottom: 4 }}>
              Fill {'{primaryManagerPhone}'}/{'{secondaryManagerPhone}'} above and anywhere else used in a template - never shown to a public site visitor.
            </div>
            <div className="field-row">
              <Field label="Manager 1 Phone">
                <input
                  type="tel"
                  value={editPrimaryManagerPhone}
                  onChange={e => setEditPrimaryManagerPhone(e.target.value)}
                  placeholder="(415) 555-0100"
                />
              </Field>
              <Field label="Manager 2 Phone">
                <input
                  type="tel"
                  value={editSecondaryManagerPhone}
                  onChange={e => setEditSecondaryManagerPhone(e.target.value)}
                  placeholder="(415) 555-0100"
                />
              </Field>
            </div>
            <button
              className="btn-primary"
              style={{ padding: '6px 14px', marginTop: 6 }}
              disabled={savingSettings}
              onClick={() => saveSettings({ primaryManagerPhone: editPrimaryManagerPhone, secondaryManagerPhone: editSecondaryManagerPhone })}
            >
              Save Phone Numbers
            </button>
          </div>

          {[
            { key: 'requestReceived', label: 'Booking Request Received' },
            { key: 'confirmation', label: 'Booking Confirmation' },
            { key: 'denied', label: 'Booking Declined' },
            { key: 'reminder', label: 'Drop-off Reminder' },
            { key: 'pickupReminder', label: 'Pickup Reminder' },
            { key: 'pickupSoon', label: 'Pickup Almost Here (2 hrs before)' },
            { key: 'billing', label: 'Billing' },
            { key: 'paid', label: 'Payment Received' },
            { key: 'cancelled', label: 'Stay Cancelled (by client)' },
            { key: 'cancellationFee', label: 'Cancellation Fee Bill' },
          ].map(({ key, label }) => (
            <div key={key} style={{ marginBottom: 12 }}>
              <div style={{ fontSize: '0.8rem', fontWeight: 500, color: '#2C3E50', marginBottom: 4 }}>{label}</div>
              <textarea
                value={editSms[key]}
                onChange={e => setEditSms(s => ({ ...s, [key]: e.target.value }))}
                rows={3}
                style={{ width: '100%', padding: '8px 10px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.82rem', fontFamily: 'inherit' }}
              />
              <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                <button
                  className="btn-primary"
                  style={{ padding: '6px 14px' }}
                  disabled={savingSettings}
                  onClick={() => saveSettings({ [`sms${key.charAt(0).toUpperCase()}${key.slice(1)}`]: editSms[key] })}
                >
                  Save {label} Text
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: '6px 14px' }}
                  onClick={() => setEditSms(s => ({ ...s, [key]: DEFAULT_SMS_TEMPLATES[key] }))}
                >
                  Reset to Default
                </button>
              </div>
            </div>
          ))}
        </div>
        {settingsError && <div className="field-error" style={{ marginBottom: 12 }}>{settingsError}</div>}

        <div className="admin-entry-row">
          <button className="btn-secondary feedback-entry" onClick={() => setShowFeedback(true)}>
            <span>💡 Ideas &amp; Bugs</span>
            {feedbackOpenCount > 0 && <span className="feedback-badge">{feedbackOpenCount}</span>}
          </button>
          <button className="btn-secondary feedback-entry" onClick={() => setShowTesters(true)}>
            <span>📢 Testers</span>
          </button>
        </div>
      </div>
    </div>
  );
}