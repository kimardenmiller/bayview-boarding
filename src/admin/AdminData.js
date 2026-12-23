import { createContext, useContext, useMemo, useState } from 'react';
import {
  buildStatement, calcCostBreakdown, calcDaycareCost, formatCostBreakdownText, formatDaycareBreakdownText,
  extraChargesTotal, stayNights,
  formatMoney, policyCancellationFee,
} from '../calc';
import { makeAdminApi } from './api';
import { buildStayLists } from './stayLists';

// The admin panel's shared data (Dec 9, 2026 - tabbed redesign). Every
// tab reads the same stay tree, lists, API helper and site settings from
// here instead of one 2,000-line component holding everything.
//
// The stay card's own state and actions (edit fields, Send Billing Text,
// Mark Paid, Approve/Deny, Cancel Stay...) live here too, not in a tab,
// so the same card works in the Stays tab and on a client's page.
//
// `settings` is App's live site settings plus their setters (the props
// AdminView receives), passed straight through. `adminSettings` is the
// whole settings row from the admin-only read made at sign-in, kept up
// to date after every save. Every settings tab fills its fields from it,
// never from App's settings, which may still be the hardcoded fallbacks
// (e.g. the $105 day rate) if App's own public read hasn't arrived yet.
// It's null only if that read failed - the settings tabs then show a
// Retry instead of editable fields (see SettingsGate). feedback/testers
// are the Ideas & Bugs and Testers lists, also fetched at sign-in.

const AdminDataContext = createContext(null);

export function useAdminData() {
  return useContext(AdminDataContext);
}

export function AdminDataProvider({
  pw, initialDogs, initialTotalStays, settings,
  feedback, setFeedback, testers, setTesters, initialAdminSettings, children,
}) {
  const [dogs, setDogs] = useState(initialDogs);
  const [adminSettings, setAdminSettings] = useState(initialAdminSettings);
  const [reloadingSettings, setReloadingSettings] = useState(false);
  const [totalStays, setTotalStays] = useState(initialTotalStays);
  const api = useMemo(() => makeAdminApi(pw), [pw]);
  const lists = useMemo(() => buildStayLists(dogs), [dogs]);

  // Every admin-data write answers with the fresh {dogs, totalStays}.
  function applyDogs(data) {
    setDogs(data.dogs);
    setTotalStays(data.totalStays);
  }

  const stayActions = useStayActions({ api, applyDogs, settings, adminSettings });
  const settingsSaver = useSettingsSaver({ api, settings, setAdminSettings });
  const statementActions = useStatementActions({ api, applyDogs, settings, adminSettings });

  // Which top tab is open, and which client's page the Clients tab
  // shows. Here (not in a tab) so a Past Stays row can open a client.
  const [tab, setTab] = useState('stays');
  const [selectedClientKey, setSelectedClientKey] = useState(null);
  function openClient(key) {
    setSelectedClientKey(key);
    setTab('clients');
  }

  // Retry after a failed sign-in settings read.
  async function reloadSettings() {
    setReloadingSettings(true);
    const { data, error } = await api.settings();
    setReloadingSettings(false);
    if (error) return;
    applySettingsRow(settings, data, { includeAboutPhotos: true });
    setAdminSettings(data);
  }

  const value = {
    pw, api, dogs, totalStays, applyDogs, lists, settings,
    feedback, setFeedback, testers, setTesters, adminSettings, reloadSettings, reloadingSettings,
    tab, setTab, selectedClientKey, setSelectedClientKey, openClient,
    ...stayActions, ...settingsSaver, ...statementActions,
  };
  return <AdminDataContext.Provider value={value}>{children}</AdminDataContext.Provider>;
}

// ── Saving site settings ───────────────────────────────────────────────
// One save path for every settings tab (Pricing, Content, Messages, and
// the Testers broadcast default). Saves through the settings function,
// then updates App's live settings so the change takes effect at once.
// Each tab then resets its own edit fields from the saved row.
function useSettingsSaver({ api, settings, setAdminSettings }) {
  const [savingSettings, setSavingSettings] = useState(false);

  // Returns { data, error }: data is the saved row, error a message to
  // show in the tab that saved.
  async function saveSettings(updates) {
    setSavingSettings(true);
    const { data, error } = await api.settings(updates);
    setSavingSettings(false);
    if (error) return { data: null, error: data?.error || 'Failed to save. Please try again.' };
    applySettingsRow(settings, data, { includeAboutPhotos: updates.aboutPhotos !== undefined });
    setAdminSettings(prev => ({ ...prev, ...data }));
    return { data, error: null };
  }

  return { saveSettings, savingSettings };
}

// Copies a settings row into App's live settings (the booking form, the
// cost math, the stay cards' default rate). About photos only when asked:
// an empty photo list is valid, so it's only trusted from a full read or
// a save that actually sent photos.
export function applySettingsRow(settings, data, { includeAboutPhotos = false } = {}) {
  if (typeof data.dayRate === 'number') settings.setRate(data.dayRate);
  if (typeof data.minimumStay === 'number') settings.setMinimumStay(data.minimumStay);
  if (typeof data.multiDogDiscount === 'number') settings.setMultiDogDiscount(data.multiDogDiscount);
  if (typeof data.holidayUpcharge === 'number') settings.setHolidayUpcharge(data.holidayUpcharge);
  if (Array.isArray(data.vets)) settings.setVets(data.vets);
  if (Array.isArray(data.packingList)) settings.setPackingList(data.packingList);
  if (includeAboutPhotos && Array.isArray(data.aboutPhotos)) settings.setAboutPhotos(data.aboutPhotos);
  if (data.cancellationPolicy) settings.setCancellationPolicy(data.cancellationPolicy);
  const templates = smsTemplatesFrom(data, settings.smsTemplates);
  if (templates) settings.setSmsTemplates(templates);
  if (data.smsFooter) settings.setSmsFooter(data.smsFooter);
}

// The settings row's sms* columns as App's smsTemplates object, keeping
// the current value for any the row doesn't include. Null when the row
// has no templates at all.
export function smsTemplatesFrom(data, current) {
  if (!(data.smsConfirmation || data.smsReminder || data.smsBilling || data.smsPickupReminder || data.smsRequestReceived || data.smsDenied || data.smsPaid)) {
    return null;
  }
  return {
    confirmation: data.smsConfirmation ?? current.confirmation,
    reminder: data.smsReminder ?? current.reminder,
    billing: data.smsBilling ?? current.billing,
    pickupReminder: data.smsPickupReminder ?? current.pickupReminder,
    pickupSoon: data.smsPickupSoon ?? current.pickupSoon,
    requestReceived: data.smsRequestReceived ?? current.requestReceived,
    denied: data.smsDenied ?? current.denied,
    paid: data.smsPaid ?? current.paid,
    cancelled: data.smsCancelled ?? current.cancelled,
    cancellationFee: data.smsCancellationFee ?? current.cancellationFee,
    statement: data.smsStatement ?? current.statement,
    daycareBilling: data.smsDaycareBilling ?? current.daycareBilling,
    extraCharges: data.smsExtraCharges ?? current.extraCharges,
  };
}

// ── Statements ──────────────────────────────────────────────────────────
// Send Statement (a client's page): one text listing every unbilled stay
// of theirs, then billStatement marks them all billed under one
// statement id. Mark Paid on a statement: one Payment Received text,
// then markPaid pays every stay on it. Text first, as everywhere else.
function useStatementActions({ api, applyDogs, settings, adminSettings }) {
  const { smsTemplates } = settings;
  const [sendingStatementKey, setSendingStatementKey] = useState(null);
  const [statementStatus, setStatementStatus] = useState({});
  const setStatus = (key, msg) => setStatementStatus(prev => ({ ...prev, [key]: msg }));
  const allDogNames = stays => [...new Set(stays.flatMap(s => s.dogNames))].join(' & ');

  async function sendStatement(client) {
    const stays = client.unbilled;
    if (stays.length === 0) return;
    const { lines, total } = buildStatement(stays);
    setSendingStatementKey(client.key);
    setStatus(client.key, null);
    // The Statement template is admin-only (never in App's public read),
    // so the saved row from sign-in is the real one.
    const sms = await api.text({
      type: 'statement', owner_name: client.name, owner_phone: client.phone,
      dog_name: allDogNames(stays), final_cost: total, billing_breakdown: lines,
      message_template: adminSettings?.smsStatement ?? smsTemplates.statement,
    });
    if (sms.error) {
      setSendingStatementKey(null);
      setStatus(client.key, 'Failed to send. Please try again.');
      return;
    }
    const { data, error } = await api.admin('billStatement', { stayIds: stays.map(s => s.id) });
    setSendingStatementKey(null);
    if (error) {
      setStatus(client.key, 'Sent, but failed to save - these stays may still show as unbilled.');
      return;
    }
    setStatus(client.key, `Statement sent - ${stays.length} stay${stays.length === 1 ? '' : 's'} moved to Awaiting Payment.`);
    applyDogs(data);
  }

  async function markStatementPaid(statement) {
    const key = statement.statementId;
    setSendingStatementKey(key);
    setStatus(key, null);
    const sms = await api.text({
      type: 'paid', owner_name: statement.ownerName, owner_phone: statement.ownerPhone,
      dog_name: allDogNames(statement.stays), message_template: smsTemplates.paid,
    });
    if (sms.error) {
      setSendingStatementKey(null);
      setStatus(key, 'Failed to send. Please try again.');
      return;
    }
    const { data, error } = await api.admin('markPaid', { stayIds: statement.stays.map(s => s.id) });
    setSendingStatementKey(null);
    if (error) {
      setStatus(key, 'Sent, but failed to save - it may show as unpaid again.');
      return;
    }
    applyDogs(data);
  }

  return { sendingStatementKey, statementStatus, sendStatement, markStatementPaid };
}

// ── Stay card state and actions ─────────────────────────────────────────
// Every client-facing action sends its text FIRST, then persists: a stay
// is only marked approved/denied/billed/paid/cancelled once the client
// has actually been texted. If the text fails, nothing is saved.
function useStayActions({ api, applyDogs, settings, adminSettings }) {
  const { rate, minimumStay, multiDogDiscount, holidayUpcharge, smsTemplates, cancellationPolicy } = settings;

  // Per-stay local edits, keyed by stay id, only saved by Save/Send.
  const [billingEdits, setBillingEdits] = useState({});
  const [billingSendStatus, setBillingSendStatus] = useState({});
  const [sendingBillId, setSendingBillId] = useState(null);
  const [sendingRequestId, setSendingRequestId] = useState(null);
  const [requestActionStatus, setRequestActionStatus] = useState({});
  const [denyReasonDrafts, setDenyReasonDrafts] = useState({});
  const [savingStayEditId, setSavingStayEditId] = useState(null);
  const [markingPaidId, setMarkingPaidId] = useState(null);
  const [paidStatus, setPaidStatus] = useState({});
  const [cancelingStayId, setCancelingStayId] = useState(null);
  const [cancelFeeDrafts, setCancelFeeDrafts] = useState({});
  const [cancelSendingId, setCancelSendingId] = useState(null);
  const [cancelStatus, setCancelStatus] = useState({});
  // One card open at a time, one editor, one waiver.
  const [expandedStayId, setExpandedStayId] = useState(null);
  const [editingStayId, setEditingStayId] = useState(null);
  const [expandedWaiver, setExpandedWaiver] = useState(null);
  // A request's extra charge lines being edited (Dec 23, 2026), keyed by
  // stay id; only saved by Save Charges.
  const [extraDrafts, setExtraDrafts] = useState({});
  const [savingExtrasId, setSavingExtrasId] = useState(null);
  const [extrasStatus, setExtrasStatus] = useState({});

  const setStatus = (setter, id, msg) => setter(prev => ({ ...prev, [id]: msg }));

  // Falls back to the stay's stored value until admin touches that field.
  function billingFieldFor(stay, field, fallback) {
    return billingEdits[stay.id]?.[field] ?? fallback;
  }

  function updateBillingField(stayId, field, value) {
    setBillingEdits(prev => ({ ...prev, [stayId]: { ...prev[stayId], [field]: value } }));
  }

  // Throws away a stay's unsaved edits and closes its editor.
  function cancelStayEdits(stayId) {
    setBillingEdits(prev => {
      const { [stayId]: _discarded, ...rest } = prev;
      return rest;
    });
    setStatus(setRequestActionStatus, stayId, null);
    setEditingStayId(null);
  }

  function editedFields(stay) {
    const checkIn = billingFieldFor(stay, 'checkIn', stay.check_in);
    return {
      checkIn,
      // A daycare day is one date.
      checkOut: stay.stay_type === 'daycare' ? checkIn : billingFieldFor(stay, 'checkOut', stay.check_out),
      dropTime: billingFieldFor(stay, 'dropTime', stay.drop_time ? stay.drop_time.slice(0, 5) : ''),
      pickupTime: billingFieldFor(stay, 'pickupTime', stay.pickup_time ? stay.pickup_time.slice(0, 5) : ''),
      finalCostRaw: billingFieldFor(stay, 'finalCost', stay.estimated_cost != null ? String(stay.estimated_cost) : ''),
    };
  }

  // The full line-item math for the (possibly edited) stay, using its
  // per-stay Daily Rate/Holiday % fields, defaulting to the site settings.
  function costBreakdownFor(stay) {
    if (stay.stay_type === 'daycare') return null; // see daycareCostFor
    const { checkIn, checkOut, dropTime, pickupTime } = editedFields(stay);
    const dayRate = Number(billingFieldFor(stay, 'dayRate', String(rate)));
    const holidayPct = Number(billingFieldFor(stay, 'holidayUpchargePct', String(holidayUpcharge * 100)));
    const numberOfDogs = stay.number_of_dogs || (stay.dogNames ? stay.dogNames.length : 1);
    return calcCostBreakdown(checkIn, checkOut, dropTime, pickupTime, dayRate, numberOfDogs, multiDogDiscount, holidayPct / 100, minimumStay);
  }

  // A daycare day's cost, always at the rate saved on the stay.
  function daycareCostFor(stay) {
    const numberOfDogs = stay.number_of_dogs || (stay.dogNames ? stay.dogNames.length : 1);
    return calcDaycareCost(stay.day_rate ?? stay.estimated_cost, numberOfDogs, multiDogDiscount);
  }

  // Saved extra charges stay in the total - they were agreed at the
  // amounts entered, so recalculating never drops or reprices them.
  function recalculateBilling(stay) {
    const breakdown = stay.stay_type === 'daycare' ? daycareCostFor(stay) : costBreakdownFor(stay);
    const extras = stay.stay_type === 'daycare' ? 0 : extraChargesTotal(stay.extra_charges);
    updateBillingField(stay.id, 'finalCost', breakdown ? (breakdown.total + extras).toFixed(2) : '');
  }

  // ── Extra charges on a request (Dec 23, 2026) ──
  function extraLinesFor(stay) {
    return extraDrafts[stay.id] ?? (stay.extra_charges || []).map(l => ({
      description: l.description, perDay: String(l.perDay), days: String(l.days),
    }));
  }
  const extrasDirty = stay => extraDrafts[stay.id] !== undefined;
  function setExtraLines(stayId, lines) {
    setExtraDrafts(prev => ({ ...prev, [stayId]: lines }));
    setStatus(setExtrasStatus, stayId, null);
  }
  function addExtraLine(stay) {
    setExtraLines(stay.id, [...extraLinesFor(stay), { description: '', perDay: '', days: String(stayNights(stay.check_in, stay.check_out)) }]);
  }
  function discardExtraLines(stayId) {
    setExtraDrafts(prev => {
      const { [stayId]: _discarded, ...rest } = prev;
      return rest;
    });
    setStatus(setExtrasStatus, stayId, null);
  }

  async function saveExtraCharges(stay) {
    const lines = extraLinesFor(stay).map(l => ({ description: l.description.trim(), perDay: Number(l.perDay), days: Number(l.days) }));
    const bad = lines.some(l => !l.description || l.perDay === '' || !Number.isFinite(l.perDay) || l.perDay < 0 || !Number.isInteger(l.days) || l.days < 1);
    if (bad || extraLinesFor(stay).some(l => String(l.perDay).trim() === '')) {
      setStatus(setExtrasStatus, stay.id, 'Each line needs a description, an amount per day and a whole number of days.');
      return;
    }
    setSavingExtrasId(stay.id);
    const { data, error } = await api.admin('setExtraCharges', { stayId: stay.id, extraCharges: lines });
    setSavingExtrasId(null);
    if (error) {
      setStatus(setExtrasStatus, stay.id, 'Failed to save. Please try again.');
      return;
    }
    discardExtraLines(stay.id);
    applyDogs(data);
    setStatus(setExtrasStatus, stay.id, 'Saved. The estimated total now includes them.');
  }

  // Resend Confirmation: texts the extra charges and the updated total,
  // asking the owner to reply in the group text. Nothing is saved - the
  // request stays pending until Kim or Estee approves it.
  async function resendConfirmation(stay) {
    setSavingExtrasId(stay.id);
    setStatus(setExtrasStatus, stay.id, null);
    const sms = await api.text({
      type: 'extra_charges', owner_name: stay.ownerName, owner_phone: stay.ownerPhone,
      dog_name: stay.dogNames.join(' & '), check_in: stay.check_in, check_out: stay.check_out,
      estimated_cost: stay.estimated_cost, extra_charges: stay.extra_charges,
      message_template: adminSettings?.smsExtraCharges ?? smsTemplates.extraCharges,
    });
    setSavingExtrasId(null);
    setStatus(setExtrasStatus, stay.id, sms.error
      ? 'Failed to send. Please try again.'
      : "Sent. It stays pending until they confirm in the group text and you approve it.");
  }

  // Send Billing Text: text first, then billStay saves any corrections
  // and stamps billed_at.
  async function sendBill(stay) {
    const { checkIn, checkOut, dropTime, pickupTime, finalCostRaw } = editedFields(stay);
    const finalCost = Number(finalCostRaw);
    if (!finalCost || finalCost <= 0) {
      setStatus(setBillingSendStatus, stay.id, 'Enter a valid amount first');
      return;
    }
    setSendingBillId(stay.id);
    setStatus(setBillingSendStatus, stay.id, null);
    // A daycare day uses the Daycare Billing template (admin-only, so the
    // saved row from sign-in is the real one) and its own breakdown.
    const isDaycare = stay.stay_type === 'daycare';
    const sms = await api.text(isDaycare ? {
      type: 'daycare_billing', owner_name: stay.ownerName, owner_phone: stay.ownerPhone,
      dog_name: stay.dogNames.join(' & '), check_in: checkIn, final_cost: finalCost,
      message_template: adminSettings?.smsDaycareBilling ?? smsTemplates.daycareBilling,
      billing_breakdown: formatDaycareBreakdownText(daycareCostFor(stay), multiDogDiscount),
    } : {
      type: 'billing', owner_name: stay.ownerName, owner_phone: stay.ownerPhone,
      dog_name: stay.dogNames.join(' & '), final_cost: finalCost, message_template: smsTemplates.billing,
      billing_breakdown: formatCostBreakdownText(costBreakdownFor(stay), multiDogDiscount, stay.extra_charges),
    });
    if (sms.error) {
      setSendingBillId(null);
      setStatus(setBillingSendStatus, stay.id, 'Failed to send. Please try again.');
      return;
    }
    const { data, error } = await api.admin('billStay', {
      stayId: stay.id, checkIn, checkOut, dropTime: dropTime || null, pickupTime: pickupTime || null, estimatedCost: finalCost,
    });
    setSendingBillId(null);
    if (error) {
      setStatus(setBillingSendStatus, stay.id, 'Sent, but failed to save - it may show as unbilled again.');
      return;
    }
    applyDogs(data);
  }

  // A cancelled stay that owes a fee: its own fee text, then
  // billCancellationFee stamps billed_at.
  async function sendCancellationFee(stay) {
    setSendingBillId(stay.id);
    setStatus(setBillingSendStatus, stay.id, null);
    const fee = Number(stay.cancellation_fee);
    const pct = stay.estimated_cost ? Math.round((fee / Number(stay.estimated_cost)) * 100) : null;
    const sms = await api.text({
      type: 'cancellation_fee', owner_name: stay.ownerName, owner_phone: stay.ownerPhone,
      dog_name: stay.dogNames.join(' & '), check_in: stay.check_in, check_out: stay.check_out,
      final_cost: fee, message_template: smsTemplates.cancellationFee,
      billing_breakdown: pct !== null
        ? `Cancellation fee: ${pct}% of your $${formatMoney(stay.estimated_cost)} estimate = $${formatMoney(fee)}`
        : `Cancellation fee: $${formatMoney(fee)}`,
    });
    if (sms.error) {
      setSendingBillId(null);
      setStatus(setBillingSendStatus, stay.id, 'Failed to send. Please try again.');
      return;
    }
    const { data, error } = await api.admin('billCancellationFee', { stayId: stay.id });
    setSendingBillId(null);
    if (error) {
      setStatus(setBillingSendStatus, stay.id, 'Sent, but failed to save - it may show as unbilled again.');
      return;
    }
    applyDogs(data);
  }

  // No text - waiving is a personal call, Kim or Estee tells the client.
  async function waiveCancellationFee(stay) {
    setSendingBillId(stay.id);
    setStatus(setBillingSendStatus, stay.id, null);
    const { data, error } = await api.admin('waiveCancellationFee', { stayId: stay.id });
    setSendingBillId(null);
    if (error) {
      setStatus(setBillingSendStatus, stay.id, 'Failed to waive. Please try again.');
      return;
    }
    applyDogs(data);
  }

  function openCancelBox(stay) {
    const { fee } = policyCancellationFee(cancellationPolicy, stay.check_in, stay.drop_time, stay.estimated_cost);
    setCancelFeeDrafts(prev => ({ ...prev, [stay.id]: String(fee) }));
    setStatus(setCancelStatus, stay.id, null);
    setCancelingStayId(stay.id);
  }

  async function cancelStayAsAdmin(stay) {
    const fee = Number(cancelFeeDrafts[stay.id]);
    setCancelSendingId(stay.id);
    setStatus(setCancelStatus, stay.id, null);
    // Daycare is silent (Dec 12, 2026, on request) - owners never get a
    // daycare text of any kind, so cancelling one just saves.
    const isDaycare = stay.stay_type === 'daycare';
    if (!isDaycare) {
      const sms = await api.text({
        type: 'cancelled', owner_name: stay.ownerName, owner_phone: stay.ownerPhone,
        dog_name: stay.dogNames.join(' & '), check_in: stay.check_in, check_out: stay.check_out,
        cancellation_fee: fee, message_template: smsTemplates.cancelled,
      });
      if (sms.error) {
        setCancelSendingId(null);
        setStatus(setCancelStatus, stay.id, 'Failed to send. Please try again.');
        return;
      }
    }
    const { data, error } = await api.admin('cancelStay', { stayId: stay.id, cancellationFee: fee });
    setCancelSendingId(null);
    if (error) {
      setStatus(setCancelStatus, stay.id, isDaycare
        ? 'Failed to cancel. Please try again.'
        : 'Texted, but failed to save the cancellation - it may still show as booked.');
      return;
    }
    setCancelingStayId(null);
    applyDogs(data);
  }

  // Save (no text): editStay corrects dates/times/cost and re-syncs the
  // calendar, never touching approval_status or billed_at.
  async function saveStayEdits(stay) {
    const { checkIn, checkOut, dropTime, pickupTime, finalCostRaw } = editedFields(stay);
    setSavingStayEditId(stay.id);
    setStatus(setRequestActionStatus, stay.id, null);
    const { data, error } = await api.admin('editStay', {
      stayId: stay.id, checkIn, checkOut, dropTime: dropTime || null, pickupTime: pickupTime || null,
      estimatedCost: finalCostRaw ? Number(finalCostRaw) : null,
    });
    setSavingStayEditId(null);
    if (error) {
      setStatus(setRequestActionStatus, stay.id, 'Failed to save. Please try again.');
      return;
    }
    applyDogs(data);
    setEditingStayId(null);
  }

  async function approveRequest(stay) {
    setSendingRequestId(stay.id);
    setStatus(setRequestActionStatus, stay.id, null);
    const sms = await api.text({
      type: 'confirmation', owner_name: stay.ownerName, owner_phone: stay.ownerPhone,
      dog_name: stay.dogNames.join(' & '), check_in: stay.check_in, check_out: stay.check_out,
      drop_time: stay.drop_time, pickup_time: stay.pickup_time, estimated_cost: stay.estimated_cost,
      extra_charges: stay.extra_charges || [],
      message_template: smsTemplates.confirmation,
    });
    if (sms.error) {
      setSendingRequestId(null);
      setStatus(setRequestActionStatus, stay.id, 'Failed to send. Please try again.');
      return;
    }
    const { data, error } = await api.admin('approveStay', { stayId: stay.id });
    setSendingRequestId(null);
    if (error) {
      setStatus(setRequestActionStatus, stay.id, 'Sent, but failed to save - it may show as pending again.');
      return;
    }
    applyDogs(data);
  }

  async function denyRequest(stay) {
    const reason = (denyReasonDrafts[stay.id] || '').trim();
    setSendingRequestId(stay.id);
    setStatus(setRequestActionStatus, stay.id, null);
    const sms = await api.text({
      type: 'denied', owner_name: stay.ownerName, owner_phone: stay.ownerPhone,
      dog_name: stay.dogNames.join(' & '), check_in: stay.check_in, check_out: stay.check_out,
      message_template: smsTemplates.denied, denial_reason: reason || null,
    });
    if (sms.error) {
      setSendingRequestId(null);
      setStatus(setRequestActionStatus, stay.id, 'Failed to send. Please try again.');
      return;
    }
    const { data, error } = await api.admin('denyStay', { stayId: stay.id, denialReason: reason || null });
    setSendingRequestId(null);
    if (error) {
      setStatus(setRequestActionStatus, stay.id, 'Sent, but failed to save - it may show as pending again.');
      return;
    }
    applyDogs(data);
  }

  // Thank-you/review text first, then markPaid stamps paid_at.
  async function markPaid(stay) {
    setMarkingPaidId(stay.id);
    setStatus(setPaidStatus, stay.id, null);
    const sms = await api.text({
      type: 'paid', owner_name: stay.ownerName, owner_phone: stay.ownerPhone,
      dog_name: stay.dogNames.join(' & '), message_template: smsTemplates.paid,
    });
    if (sms.error) {
      setMarkingPaidId(null);
      setStatus(setPaidStatus, stay.id, 'Failed to send. Please try again.');
      return;
    }
    const { data, error } = await api.admin('markPaid', { stayId: stay.id });
    setMarkingPaidId(null);
    if (error) {
      setStatus(setPaidStatus, stay.id, 'Sent, but failed to save - it may show as unpaid again.');
      return;
    }
    applyDogs(data);
  }

  return {
    billingEdits, billingSendStatus, sendingBillId, sendingRequestId, requestActionStatus,
    denyReasonDrafts, setDenyReasonDrafts, savingStayEditId, markingPaidId, paidStatus,
    cancelingStayId, setCancelingStayId, cancelFeeDrafts, setCancelFeeDrafts, cancelSendingId, cancelStatus,
    expandedStayId, setExpandedStayId, editingStayId, setEditingStayId, expandedWaiver, setExpandedWaiver,
    billingFieldFor, updateBillingField, cancelStayEdits, costBreakdownFor, daycareCostFor, recalculateBilling,
    sendBill, sendCancellationFee, waiveCancellationFee, openCancelBox, cancelStayAsAdmin,
    saveStayEdits, approveRequest, denyRequest, markPaid,
    extraLinesFor, extrasDirty, setExtraLines, addExtraLine, discardExtraLines, saveExtraCharges, resendConfirmation,
    savingExtrasId, extrasStatus,
  };
}
