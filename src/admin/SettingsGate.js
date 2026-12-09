import { useAdminData } from './AdminData';

// Wraps every settings editor (Pricing, Content, Messages). It renders
// them only once the full settings row has loaded at sign-in, so their
// fields always start from what's actually saved. If that read failed,
// a Retry shows instead: editing fields filled with fallback defaults
// could save them over the real values.
export default function SettingsGate({ children }) {
  const { adminSettings, reloadSettings, reloadingSettings } = useAdminData();
  if (adminSettings) return children;
  return (
    <div className="rate-setting">
      <div className="field-error" style={{ marginTop: 0 }}>Couldn't load the saved settings, so these can't be edited yet.</div>
      <button className="btn-secondary" style={{ padding: '6px 14px', marginTop: 8 }} disabled={reloadingSettings} onClick={reloadSettings}>
        {reloadingSettings ? 'Loading...' : 'Retry'}
      </button>
    </div>
  );
}
