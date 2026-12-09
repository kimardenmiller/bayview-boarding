import { useState } from 'react';
import { formatMoney, formatCancellationPolicy } from '../calc';
import { useAdminData } from './AdminData';
import { DEFAULT_DAYCARE_RATE } from '../defaults';
import SettingsGate from './SettingsGate';

// Pricing tab: day rate, minimum stay, 2nd+ dog discount, holiday
// upcharge, cancellation policy, daycare day rate. Each field saves on
// its own. Fields
// start from the settings row loaded at sign-in (see SettingsGate).

// The cancellation policy editor's 5 number fields, as input strings.
const POLICY_FIELDS = ['lateHours', 'lastMinuteHours', 'earlyFeePercent', 'lateFeePercent', 'lastMinuteFeePercent'];
function policyToStrings(policy) {
  return Object.fromEntries(POLICY_FIELDS.map(k => [k, String(policy[k])]));
}

const numberInput = { width: 80, padding: '6px 10px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.95rem' };
const hint = { fontSize: '0.75rem', color: '#6B7A8A', marginTop: 4 };

export default function PricingTab() {
  return <SettingsGate><PricingEditor /></SettingsGate>;
}

function PricingEditor() {
  const { settings, adminSettings: saved, saveSettings, savingSettings } = useAdminData();
  const [settingsError, setSettingsError] = useState('');
  const { rate, minimumStay, multiDogDiscount, holidayUpcharge, cancellationPolicy } = settings;
  const [editRate, setEditRate] = useState(saved.dayRate);
  const [editMinimumStay, setEditMinimumStay] = useState(String(saved.minimumStay));
  const [editMultiDogDiscount, setEditMultiDogDiscount] = useState(String(saved.multiDogDiscount * 100));
  const [editHolidayUpcharge, setEditHolidayUpcharge] = useState(String(saved.holidayUpcharge * 100));
  const [editPolicy, setEditPolicy] = useState(() => policyToStrings(saved.cancellationPolicy || cancellationPolicy));
  const savedDaycareRate = saved.daycareRate ?? DEFAULT_DAYCARE_RATE;
  const [editDaycareRate, setEditDaycareRate] = useState(String(savedDaycareRate));

  // Every save returns the whole row - reset all fields to what's saved.
  async function save(updates) {
    setSettingsError('');
    const { data, error } = await saveSettings(updates);
    if (error) {
      setSettingsError(error);
      return;
    }
    setEditRate(data.dayRate);
    setEditMinimumStay(String(data.minimumStay));
    setEditMultiDogDiscount(String(data.multiDogDiscount * 100));
    setEditHolidayUpcharge(String(data.holidayUpcharge * 100));
    if (data.cancellationPolicy) setEditPolicy(policyToStrings(data.cancellationPolicy));
    if (data.daycareRate != null) setEditDaycareRate(String(data.daycareRate));
  }

  return (
    <>
      <div className="rate-setting day-rate-editor">
        <label className="field-label">Day Rate (per 24 hours)</label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span>$</span>
          <input type="number" value={editRate} onChange={e => setEditRate(e.target.value)} style={numberInput} />
          <button className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings} onClick={() => save({ dayRate: Number(editRate) })}>Save</button>
        </div>
        <div style={hint}>Billed by the fraction of a day · Current rate: ${formatMoney(rate)}/day</div>
      </div>

      <div className="rate-setting minimum-stay-editor">
        <label className="field-label">Minimum Stay (days)</label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="number" value={editMinimumStay} onChange={e => setEditMinimumStay(e.target.value)} style={numberInput} />
          <button className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings} onClick={() => save({ minimumStay: Number(editMinimumStay) })}>Save</button>
        </div>
        <div style={hint}>The shortest a stay is ever billed as, even for a same-day drop-in · Current: {minimumStay}-day minimum</div>
      </div>

      <div className="rate-setting discount-editor">
        <label className="field-label">2nd+ Dog Discount</label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="number" value={editMultiDogDiscount} onChange={e => setEditMultiDogDiscount(e.target.value)} style={numberInput} />
          <span>%</span>
          <button className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings} onClick={() => save({ multiDogDiscount: Number(editMultiDogDiscount) / 100 })}>Save</button>
        </div>
        <div style={hint}>Off each additional dog's nightly rate · Current: {multiDogDiscount * 100}%</div>
      </div>

      <div className="rate-setting holiday-editor">
        <label className="field-label">Holiday Upcharge</label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="number" value={editHolidayUpcharge} onChange={e => setEditHolidayUpcharge(e.target.value)} style={numberInput} />
          <span>%</span>
          <button className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings} onClick={() => save({ holidayUpcharge: Number(editHolidayUpcharge) / 100 })}>Save</button>
        </div>
        <div style={hint}>On holiday nights (New Year's, MLK, Ski Week, etc.) · Current: {holidayUpcharge * 100}%</div>
      </div>

      {/* Exactly 3 tiers, counted back from drop-off; the fee is a % of
          the stay's estimate. Always the current policy, applied when
          the client cancels (no per-stay snapshot). */}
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
              style={{ ...numberInput, width: 70 }}
            />
            <span>hours before drop-off:</span>
            <input
              type="number" aria-label={`Tier ${i + 1} fee percent`}
              value={editPolicy[feeKey]}
              onChange={e => setEditPolicy(p => ({ ...p, [feeKey]: e.target.value }))}
              style={{ ...numberInput, width: 70 }}
            />
            <span>% fee</span>
          </div>
        ))}
        <button
          className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings}
          onClick={() => save({ cancellationPolicy: Object.fromEntries(POLICY_FIELDS.map(k => [k, Number(editPolicy[k])])) })}
        >
          Save Cancellation Policy
        </button>
        <div style={hint}>
          Fee is a % of the stay's estimate. A pending request can always be withdrawn free. Current: {formatCancellationPolicy(cancellationPolicy)}
        </div>
      </div>
      {/* Admin-only daycare (Dec 9, 2026): the default rate per daycare
          day. A client's own rate (their page in Clients) overrides it. */}
      <div className="rate-setting daycare-rate-editor">
        <label className="field-label">Daycare Day Rate</label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span>$</span>
          <input type="number" aria-label="Daycare day rate" value={editDaycareRate} onChange={e => setEditDaycareRate(e.target.value)} style={numberInput} />
          <button className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings} onClick={() => save({ daycareRate: Number(editDaycareRate) })}>Save</button>
        </div>
        <div style={hint}>Per daycare day, 2nd+ dog discount applies · A client's own rate on their page overrides it · Current: ${formatMoney(savedDaycareRate)}/day</div>
      </div>
      {settingsError && <div className="field-error" style={{ marginBottom: 12 }}>{settingsError}</div>}
    </>
  );
}
