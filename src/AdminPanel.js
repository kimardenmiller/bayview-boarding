import { useState } from 'react';
import { supabase } from './supabase';
import { AdminDataProvider, useAdminData } from './admin/AdminData';
import StaysTab from './admin/StaysTab';
import PricingTab from './admin/PricingTab';
import ContentTab from './admin/ContentTab';
import MessagesTab from './admin/MessagesTab';
import IdeasTestersTab from './admin/IdeasTestersTab';

// The entire admin panel - split into its own lazy-loaded chunk (Sept
// 30, 2026, on request - code-splitting for mobile PageSpeed), since
// it's roughly half this app's total JS, fully password-gated, and
// used by exactly two people (Kim and Estee) - no regular visitor ever
// needs any of this code, yet it used to ship in everyone's initial
// bundle regardless. App.js loads this behind React.lazy() only once
// someone actually opens the nav menu's "Admin" item or lands on the
// bookmarked ?admin URL.

// Since Dec 9, 2026 the panel is tabs (src/admin/), each its own file:
// Stays, Pricing, Content, Messages, and Ideas, Bugs & Testers. This file
// is just sign-in and the tab bar.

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
      <AdminTabs onClose={onClose} />
    </AdminDataProvider>
  );
}

const TABS = [
  { key: 'stays', label: 'Stays', Component: StaysTab },
  { key: 'pricing', label: 'Pricing', Component: PricingTab },
  { key: 'content', label: 'Content', Component: ContentTab },
  { key: 'messages', label: 'Messages', Component: MessagesTab },
  { key: 'ideas', label: 'Ideas, Bugs & Testers', Component: IdeasTestersTab },
];

// Every tab stays mounted (just hidden), so unsaved edits survive
// switching tabs. The tab row scrolls sideways on a narrow phone.
function AdminTabs({ onClose }) {
  const { feedback } = useAdminData();
  const [tab, setTab] = useState('stays');
  const feedbackOpenCount = feedback.filter(f => f.status === 'open').length;

  return (
    <div className="admin-overlay">
      <div className="admin-panel">
        <div className="admin-header">
          <h2>Bayview Boarding — Admin</h2>
          <button className="close-btn" onClick={onClose}>✕</button>
        </div>

        <div className="admin-tabs" role="tablist" aria-label="Admin sections">
          {TABS.map(({ key, label }) => (
            <button
              key={key}
              id={`admin-tab-${key}`}
              role="tab"
              aria-selected={tab === key}
              aria-controls={`admin-panel-${key}`}
              className={`admin-tab${tab === key ? ' active' : ''}`}
              onClick={() => setTab(key)}
            >
              {label}
              {key === 'ideas' && feedbackOpenCount > 0 && <span className="feedback-badge" style={{ marginLeft: 6 }}>{feedbackOpenCount}</span>}
            </button>
          ))}
        </div>

        {TABS.map(({ key, Component }) => (
          <div key={key} id={`admin-panel-${key}`} role="tabpanel" aria-labelledby={`admin-tab-${key}`} hidden={tab !== key}>
            <Component />
          </div>
        ))}
      </div>
    </div>
  );
}
