import { useState } from 'react';
import { DEFAULT_SMS_FOOTER, DEFAULT_SMS_TEMPLATES } from '../defaults';
import Field from '../Field';
import { useAdminData, smsTemplatesFrom } from './AdminData';
import SettingsGate from './SettingsGate';

// Messages tab: the shared text footer, the 2 manager phone numbers, and
// every SMS template, each with its own Save and Reset to Default. All
// start from the settings row loaded at sign-in (see SettingsGate).

export const TEMPLATE_LABELS = [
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
  { key: 'statement', label: 'Statement' },
  { key: 'daycareBilling', label: 'Daycare Billing' },
  { key: 'extraCharges', label: 'Extra Charges (Resend Confirmation)' },
];

const textarea = { width: '100%', padding: '8px 10px', border: '1.5px solid #3D3F42', borderRadius: 6, fontSize: '0.82rem', fontFamily: 'inherit' };
const heading = { fontSize: '0.8rem', fontWeight: 500, color: '#A3B5C5', marginBottom: 4 };
const note = { fontSize: '0.72rem', color: '#938A7E', marginBottom: 4 };

export default function MessagesTab() {
  return <SettingsGate><MessagesEditor /></SettingsGate>;
}

function MessagesEditor() {
  const { adminSettings: saved, saveSettings, savingSettings } = useAdminData();
  const [editSms, setEditSms] = useState(() => smsTemplatesFrom(saved, DEFAULT_SMS_TEMPLATES) || DEFAULT_SMS_TEMPLATES);
  const [editSmsFooter, setEditSmsFooter] = useState(saved.smsFooter || DEFAULT_SMS_FOOTER);
  // Admin-only columns - never in App's public settings.
  const [editPrimaryManagerPhone, setPrimaryPhoneDraft] = useState(saved.primaryManagerPhone || '');
  const [editSecondaryManagerPhone, setSecondaryPhoneDraft] = useState(saved.secondaryManagerPhone || '');
  const [settingsError, setSettingsError] = useState('');

  async function save(updates) {
    setSettingsError('');
    const { data, error } = await saveSettings(updates);
    if (error) {
      setSettingsError(error);
      return;
    }
    // Only reset the fields this save actually wrote, so unsaved edits
    // to the other templates survive.
    if (data.smsFooter) setEditSmsFooter(data.smsFooter);
    for (const { key } of TEMPLATE_LABELS) {
      const column = `sms${key.charAt(0).toUpperCase()}${key.slice(1)}`;
      if (updates[column] !== undefined && data[column] !== undefined) setEditSms(s => ({ ...s, [key]: data[column] }));
    }
    if (updates.primaryManagerPhone !== undefined) setPrimaryPhoneDraft(data.primaryManagerPhone ?? '');
    if (updates.secondaryManagerPhone !== undefined) setSecondaryPhoneDraft(data.secondaryManagerPhone ?? '');
  }

  return (
    <>
      <div className="rate-setting sms-editor">
        <label className="field-label">SMS Message Templates</label>
        <div style={{ fontSize: '0.72rem', color: '#938A7E', marginBottom: 10 }}>
          Placeholders: {'{firstName} {dogName} {dogVerb} {dropDate} {dropTime} {pickDate} {pickTime} {estimatedCost} {finalCost} {billingBreakdown} {packingList} {primaryManagerPhone} {secondaryManagerPhone} {denialReason} (Booking Declined only) {cancellationFeeNote} (Stay Cancelled only) {extraCharges} {extraChargesNote} (a request\'s extra charges; the note is blank when there are none)'}
        </div>

        <div className="text-footer-editor" style={{ marginBottom: 12 }}>
          <div style={heading}>Text Message Footer</div>
          <div style={note}>
            Appended once, automatically, to the end of every outbound text below - not stored in each one separately.
          </div>
          <textarea value={editSmsFooter} onChange={e => setEditSmsFooter(e.target.value)} rows={2} style={textarea} />
          <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
            <button className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings} onClick={() => save({ smsFooter: editSmsFooter })}>
              Save Footer Text
            </button>
            <button type="button" className="btn-secondary" style={{ padding: '6px 14px' }} onClick={() => setEditSmsFooter(DEFAULT_SMS_FOOTER)}>
              Reset to Default
            </button>
          </div>
        </div>

        <div className="manager-phones-editor" style={{ marginBottom: 12 }}>
          <div style={heading}>Manager Phone Numbers</div>
          <div style={note}>
            Fill {'{primaryManagerPhone}'}/{'{secondaryManagerPhone}'} above and anywhere else used in a template - never shown to a public site visitor.
          </div>
          <div className="field-row">
            <Field label="Manager 1 Phone">
              <input type="tel" value={editPrimaryManagerPhone} onChange={e => setPrimaryPhoneDraft(e.target.value)} placeholder="(415) 555-0100" />
            </Field>
            <Field label="Manager 2 Phone">
              <input type="tel" value={editSecondaryManagerPhone} onChange={e => setSecondaryPhoneDraft(e.target.value)} placeholder="(415) 555-0100" />
            </Field>
          </div>
          <button
            className="btn-primary"
            style={{ padding: '6px 14px', marginTop: 6 }}
            disabled={savingSettings}
            onClick={() => save({ primaryManagerPhone: editPrimaryManagerPhone, secondaryManagerPhone: editSecondaryManagerPhone })}
          >
            Save Phone Numbers
          </button>
        </div>

        {TEMPLATE_LABELS.map(({ key, label }) => (
          <div key={key} style={{ marginBottom: 12 }}>
            <div style={heading}>{label}</div>
            <textarea value={editSms[key]} onChange={e => setEditSms(s => ({ ...s, [key]: e.target.value }))} rows={3} style={textarea} />
            <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
              <button
                className="btn-primary"
                style={{ padding: '6px 14px' }}
                disabled={savingSettings}
                onClick={() => save({ [`sms${key.charAt(0).toUpperCase()}${key.slice(1)}`]: editSms[key] })}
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
    </>
  );
}
