import { useState } from 'react';
import { supabase } from './supabase';
import { WAIVER_SECTIONS } from './waiver';
import { formatDate, todayISO, calcCostBreakdown, formatMoney, emptyDog, dogIsComplete, dogProfileErrors, vetDropdownOptions, VET_OTHER, meetGreetErrors, formatCancellationPolicy, formatTime12h } from './calc';
import CostBreakdown from './CostBreakdown';
import Field, { RequiredLegend, RequiredMark } from './Field';
import DogProfileFields from './DogProfileFields';

// The entire booking wizard (Owner Info -> Dog pages -> Stay Dates ->
// Waiver -> Sign -> Confirmation) - split into its own lazy-loaded chunk
// (Sept 30, 2026, on request - code-splitting for mobile PageSpeed),
// since a first-time visitor's very first paint is the Landing page,
// which needs none of this. App.js loads this behind React.lazy() only
// once the visitor actually clicks "Book a Stay" (or lands on the
// bookmarked ?book URL).

function Header({ onTitleClick }) {
  return (
    <header className="header">
      <div className="header-inner">
        <button className="wordmark wordmark--link" onClick={onTitleClick}>Bayview Boarding</button>
        <div className="header-sub">San Rafael, California</div>
      </div>
    </header>
  );
}

// Step count is dynamic: Owner + one page per dog + Dates + Agreement +
// Sign, so the labels/total must be computed from numberOfDogs rather
// than hardcoded.
// Fixed 4-step model (Sept 17, 2026 - dog pages moved off the top-level
// wizard entirely and into an "Edit" sub-view launched from the owner
// page's dog list, so they no longer add their own steps here).
function Progress({ step }) {
  const labels = ['Your Info', 'Stay Dates', 'Agreement', 'Sign'];
  const total = labels.length;
  return (
    <div className="progress-wrap">
      <div className="progress-bar">
        <div className="progress-fill" style={{ width: `${(step / (total - 1)) * 100}%` }} />
      </div>
      <div className="progress-label">{labels[step]} — Step {step + 1} of {total}</div>
    </div>
  );
}

function StepOwner({ data, onChange, onNext, vetOptions, multiDogDiscount }) {
  const [errors, setErrors] = useState({});
  const [looking, setLooking] = useState(false);
  const [found, setFound] = useState(false);
  // Set while a dog's own page is open in place of the owner page's usual
  // JSX (Sept 17, 2026 - dog editing moved off a forced sequential per-dog
  // flow and onto this "Edit" list instead, so Continue here can go
  // straight to Stay Dates once every dog on the list is complete).
  const [editingDogIndex, setEditingDogIndex] = useState(null);

  async function lookupPhone() {
    if (!data.ownerPhone.trim()) return;
    setLooking(true);
    const { data: result } = await supabase.functions.invoke('lookup-client', {
      body: { phone: data.ownerPhone.trim() },
    });
    if (result?.found) {
      const r = result.client;
      onChange('ownerName', r.owner_name || '');
      onChange('ownerEmail', r.owner_email || '');
      if (r.vet_name) onChange('vetName', r.vet_name);
      if (r.dogs && r.dogs.length > 0) {
        // Grow the dog-page count to match every known dog, not just slot
        // 0 - a returning owner with 2 dogs on file should see both
        // prefilled without having to know to bump "Number of Dogs" first.
        const base = data.dogs.slice(0, Math.max(data.dogs.length, r.dogs.length));
        while (base.length < r.dogs.length) base.push(emptyDog());
        onChange('dogs', base.map((dog, i) => {
          const rd = r.dogs[i];
          if (!rd) return dog;
          return {
            ...dog,
            name: rd.dog_name || dog.name,
            breed: rd.dog_breed || dog.breed,
            dob: rd.dog_dob || dog.dob,
            spayNeuter: rd.spay_neuter || dog.spayNeuter,
          };
        }));
      }
      setFound(true);
    } else {
      setFound(false);
    }
    onChange('newOwner', !result?.found);
    setLooking(false);
  }

  // Continue quietly checks whether this phone belongs to an owner on file
  // (Dec 23, 2026), so Stay Dates can ask a NEW owner for meet-and-greet
  // times. Doesn't wait for the answer or fill anything in. A failed check
  // counts as new - asking a returning owner is harmless, and submit-booking
  // ignores the answer for a phone it already knows.
  function continueToDates() {
    if (!validate()) return;
    const phone = data.ownerPhone.trim();
    supabase.functions.invoke('lookup-client', { body: { phone } })
      .then(({ data: result }) => onChange('newOwner', !result?.found))
      .catch(() => onChange('newOwner', true));
    onNext();
  }

  // "Add Dog" / delete (Sept 17, 2026 - replaced the old "Number of Dogs"
  // number input entirely). Always keeps at least one dog - removeDog is
  // a no-op at length 1, and the Delete button itself is hidden then, so
  // dogs.length can never reach 0 and there's no longer a "must be at
  // least 1" error state to report. A newly added dog opens straight into
  // its own edit page, same as clicking Edit on an existing one.
  //
  // Dec 24, 2026 (on request): a new owner starts with NO dogs - a blank
  // "Dog 1" row got skipped in favor of Add Dog, leaving a blank dog that
  // kept Continue disabled. A new dog is added as a draft (isDraft) that
  // the list doesn't show; Done keeps it, Back to Dogs drops it, so
  // closing early never leaves a blank row behind. Delete can now remove
  // the last dog too - the list then shows only "+ Add your first dog".
  function addDog() {
    onChange('dogs', dogs => [...dogs, { ...emptyDog(), isDraft: true }]);
    setEditingDogIndex(data.dogs.length);
  }

  function finishDog() {
    onChange('dogs', dogs => dogs.map(d => d.isDraft ? { ...d, isDraft: false } : d));
    setEditingDogIndex(null);
  }

  function leaveDog() {
    onChange('dogs', dogs => dogs.filter(d => !d.isDraft));
    setEditingDogIndex(null);
  }

  function removeDog(index) {
    onChange('dogs', dogs => dogs.filter((_, i) => i !== index));
  }

  const savedDogs = data.dogs.filter(d => !d.isDraft);

  // Pure - no state writes - so it can also drive the Continue button's
  // disabled state on every render, not just report errors after a click.
  function getErrors() {
    const e = {};
    if (!data.ownerPhone.trim()) e.ownerPhone = 'Required';
    if (!data.ownerName.trim()) e.ownerName = 'Required';
    if (!data.ownerEmail.trim()) e.ownerEmail = 'Required';
    if (!data.vetName || data.vetName === 'Select a Vet') e.vetName = 'Required';
    if (data.vetName === VET_OTHER && !(data.vetOther || '').trim()) e.vetOther = "Required - type your vet's name";
    if (savedDogs.length === 0) e.dogs = 'Add at least one dog';
    else if (!savedDogs.every(dogIsComplete)) e.dogs = 'Every dog needs its full profile filled in - click Edit on each one below.';
    return e;
  }

  // What's still missing, in plain words, shown under a disabled Continue.
  function missingMessage() {
    const parts = [];
    if (!data.ownerPhone.trim()) parts.push('Add your phone number');
    if (!data.ownerName.trim()) parts.push('Add your full name');
    if (!data.ownerEmail.trim()) parts.push('Add your email address');
    if (!data.vetName || data.vetName === 'Select a Vet') parts.push('Choose your veterinarian');
    else if (data.vetName === VET_OTHER && !(data.vetOther || '').trim()) parts.push("Add your vet's name");
    if (savedDogs.length === 0) parts.push('Add at least one dog');
    savedDogs.forEach((dog, i) => {
      if (!dogIsComplete(dog)) parts.push(`Finish ${dog.name.trim() || `Dog ${i + 1}`}'s profile`);
    });
    return parts.join('. ') + (parts.length ? '.' : '');
  }

  function validate() {
    const e = getErrors();
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  const canContinue = Object.keys(getErrors()).length === 0;

  // A returning owner's vet that isn't on the clinic list (typed in under
  // "Other" before) shows as its own choice, the same way My Stays does.
  const vetChoices = data.vetName && !vetOptions.includes(data.vetName)
    ? [vetOptions[0], data.vetName, ...vetOptions.slice(1)]
    : vetOptions;

  if (editingDogIndex !== null) {
    return (
      <StepDogPage
        data={data}
        onChange={onChange}
        index={editingDogIndex}
        onNext={finishDog}
        onBack={leaveDog}
      />
    );
  }

  return (
    <div className="step">
      {/* Moved here from the landing page (Sept 21, 2026, on request) -
          the actual booking page, right above the first field, is where
          this matters most. */}
      <p className="request-notice">
        You are entering a non-binding booking request that will be reviewed and confirmed,
        usually within a few hours, always within 24 hours. In the event we need to turn down
        your request we'll explain why.
      </p>
      <h2 className="step-title">Owner Information</h2>
      <p className="step-intro">
        First time boarding with us? Fill out your info below, then click
        Edit on each dog to fill out their profile — we ask everything up
        front so nothing's missing when you drop off.
      </p>
      <RequiredLegend />
      <Field label="Phone Number" required hint="Returning client? Enter your number and click Look up to auto-fill." error={errors.ownerPhone}>
        <div className="email-row">
          <input value={data.ownerPhone} onChange={e => onChange('ownerPhone', e.target.value)} placeholder="(415) 555-0100" type="tel" />
          <button className="btn-secondary" onClick={lookupPhone} style={{ whiteSpace: 'nowrap', padding: '10px 14px' }}>
            {looking ? '...' : 'Look up'}
          </button>
        </div>
        {found && <div style={{ fontSize: '0.78rem', color: '#7D9B76', marginTop: 4 }}>✓ Info found — please review below</div>}
      </Field>
      <Field label="Your Full Name" required error={errors.ownerName}>
        <input value={data.ownerName} onChange={e => onChange('ownerName', e.target.value)} placeholder="Jane Smith" />
      </Field>
      <Field label="Email Address" required error={errors.ownerEmail}>
        <input value={data.ownerEmail} onChange={e => onChange('ownerEmail', e.target.value)} placeholder="jane@email.com" type="email" />
      </Field>
      <Field label="Veterinarian" required error={errors.vetName}>
        <select aria-label="Veterinarian" value={data.vetName} onChange={e => onChange('vetName', e.target.value)}>
          {vetChoices.map((v, i) => <option key={i} value={v}>{v}</option>)}
        </select>
      </Field>
      {data.vetName === VET_OTHER && (
        <Field label="Your vet's name" required error={errors.vetOther}>
          <input aria-label="Your vet's name" value={data.vetOther || ''} onChange={e => onChange('vetOther', e.target.value)} />
        </Field>
      )}
      <Field label="Dogs" required error={errors.dogs}>
        <div className="dog-count-list">
          {data.dogs.map((dog, i) => dog.isDraft ? null : (
            <div className="dog-count-row" key={i}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span>{dog.name.trim() || `Dog ${i + 1}`}</span>
                {!dogIsComplete(dog) && <span className="dog-needs-updating">Needs updating</span>}
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" className="btn-secondary" onClick={() => setEditingDogIndex(i)}>Edit</button>
                <button type="button" className="btn-secondary" onClick={() => removeDog(i)}>Delete</button>
              </div>
            </div>
          ))}
        </div>
        <button type="button" className="btn-secondary" onClick={addDog}>
          {savedDogs.length === 0 ? '+ Add your first dog' : '+ Add Dog'}
        </button>
        {savedDogs.length > 1 && (
          <div style={{ fontSize: '0.78rem', color: '#7D9B76', marginTop: 8 }}>
            {multiDogDiscount * 100}% off each additional dog's nightly rate.
          </div>
        )}
      </Field>
      <div className="step-actions">
        <button className="btn-primary" onClick={continueToDates} disabled={!canContinue}>Continue</button>
      </div>
      {!canContinue && <p className="continue-missing">{missingMessage()}</p>}
    </div>
  );
}

// Two optional date + time choices for a new owner's meet and greet
// (Dec 23, 2026). `value` is always a 2-entry array of {date, time}.
function MeetGreetFields({ value, onChange, errors = [] }) {
  const choices = value && value.length === 2 ? value : [{ date: '', time: '' }, { date: '', time: '' }];
  function set(i, field, v) {
    onChange(choices.map((c, j) => j === i ? { ...c, [field]: v } : c));
  }
  return (
    <div className="meet-greet">
      <label className="field-label">Please give us two dates and times when you could come for a meet and greet.</label>
      {['First choice', 'Second choice'].map((label, i) => (
        <div className="field-row" key={label}>
          <Field label={`${label} date`} error={errors[i]}>
            <input type="date" aria-label={`${label} date`} min={todayISO()} value={choices[i].date} onChange={e => set(i, 'date', e.target.value)} />
          </Field>
          <Field label={`${label} time`} error={errors[i] ? ' ' : ''}>
            <input type="time" aria-label={`${label} time`} value={choices[i].time} onChange={e => set(i, 'time', e.target.value)} />
          </Field>
        </div>
      ))}
    </div>
  );
}

// One page per dog, titled "Dog 1", "Dog 2", etc. - `index` picks which
// entry of data.dogs this page edits. Vet and dog count live on the
// owner page now (see StepOwner); only per-dog fields live here - in
// DogProfileFields since Oct 30, 2026, shared with My Stays.
function StepDogPage({ data, onChange, index, onNext, onBack }) {
  const dog = data.dogs[index];

  function updateDog(field, value) {
    onChange('dogs', dogs => dogs.map((d, i) => i === index ? { ...d, [field]: value } : d));
  }

  // Checked live (Dec 26, 2026, on request): while Done is gray, every
  // missing or invalid field shows in red with its message, so the owner
  // can see exactly what's left rather than a button that won't click.
  const errors = dogProfileErrors(dog);
  const canContinue = Object.keys(errors).length === 0;

  return (
    <div className="step">
      <h2 className="step-title">Dog {index + 1}</h2>
      <DogProfileFields dog={dog} onField={updateDog} errors={errors} />
      {!canContinue && (
        <p className="field-error dog-page-missing">Please fill in the fields marked in red to finish this dog.</p>
      )}
      <div className="step-actions">
        <button className="btn-secondary" onClick={onBack}>← Back to Dogs</button>
        <button className="btn-primary" onClick={onNext} disabled={!canContinue}>Done</button>
      </div>
    </div>
  );
}

function StepDates({ data, onChange, onNext, onBack, rate, minimumStay, multiDogDiscount, holidayUpcharge, cancellationPolicy, dateChange }) {
  const [errors, setErrors] = useState({});
  // Checked live on every render (Dec 24, 2026), so changing check-in or
  // drop-off after entering a meet and greet re-checks it right away.
  const askMeetGreet = data.newOwner && !dateChange;
  const meetGreetProblems = askMeetGreet ? meetGreetErrors(data.meetGreet, data.checkIn, data.dropTime) : [];

  function getErrors() {
    const e = {};
    if (!data.checkIn) e.checkIn = 'Required';
    if (!data.checkOut) e.checkOut = 'Required';
    if (!data.dropTime) e.dropTime = 'Required';
    if (!data.pickupTime) e.pickupTime = 'Required';
    // The date input's min attribute is only a UI hint - a real check is
    // needed here too (e.g. a stale page left open overnight, or a value
    // set some other way than the picker).
    if (data.checkIn && data.checkIn < todayISO()) e.checkIn = 'Check-in cannot be in the past';
    if (data.checkIn && data.checkOut && data.checkOut < data.checkIn) e.checkOut = 'Check-out must be after check-in';
    // A same-day stay has drop-off and pick-up on the same calendar date,
    // so pick-up must actually be later in the day - a multi-day stay has
    // no such constraint (an evening drop-off and a morning pick-up two
    // days later is completely normal).
    if (data.checkIn && data.checkOut && data.checkIn === data.checkOut &&
        data.dropTime && data.pickupTime && data.pickupTime <= data.dropTime) {
      e.pickupTime = 'Pick-up must be after drop-off for a same-day stay';
    }
    if (meetGreetProblems.some(Boolean)) e.meetGreet = 'meet and greet';
    return e;
  }

  function validate() {
    const e = getErrors();
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  // Continue is greyed out only while a field is genuinely empty - a
  // filled-in but semantically invalid date (past check-in, check-out
  // before check-in) stays clickable, so the specific error message from
  // getErrors() above can actually be seen instead of leaving an
  // unexplained grey button once every field has *something* in it.
  const isComplete = !!(data.checkIn && data.checkOut && data.dropTime && data.pickupTime) && !meetGreetProblems.some(Boolean);

  const breakdown = calcCostBreakdown(data.checkIn, data.checkOut, data.dropTime, data.pickupTime, rate, data.dogs.length, multiDogDiscount, holidayUpcharge, minimumStay);

  return (
    <div className="step">
      <h2 className="step-title">Stay Dates</h2>
      {dateChange && (
        <p className="request-notice">
          Changing the dates of {dateChange.dogNames.join(' & ') || 'your dog'}'s stay
          ({formatDate(dateChange.check_in)} {formatTime12h(dateChange.drop_time)} → {formatDate(dateChange.check_out)} {formatTime12h(dateChange.pickup_time)}).
          Your current booking stays in place until we confirm the new dates, and there's no fee for a date change.
        </p>
      )}
      <RequiredLegend />
      <div className="field-row">
        <Field label="Check-in Date" required error={errors.checkIn}>
          <input type="date" aria-label="Check-in Date" value={data.checkIn} min={todayISO()} onChange={e => onChange('checkIn', e.target.value)} />
        </Field>
        <Field label="Check-out Date" required error={errors.checkOut}>
          <input type="date" aria-label="Check-out Date" value={data.checkOut} min={data.checkIn || todayISO()} onChange={e => onChange('checkOut', e.target.value)} />
        </Field>
      </div>
      <div className="field-row">
        <Field label="Drop-off Time" required error={errors.dropTime}>
          <input type="time" aria-label="Drop-off Time" value={data.dropTime} onChange={e => onChange('dropTime', e.target.value)} />
        </Field>
        <Field label="Pick-up Time" required error={errors.pickupTime}>
          <input type="time" aria-label="Pick-up Time" value={data.pickupTime} onChange={e => onChange('pickupTime', e.target.value)} />
        </Field>
      </div>
      {breakdown && (
        <div className="cost-estimate">
          <span>Estimated cost</span>
          <strong>${formatMoney(breakdown.total)}</strong>
          <CostBreakdown breakdown={breakdown} multiDogDiscount={multiDogDiscount} />
          <div className="cost-note">
            Based on ${formatMoney(rate)}/day, billed for the actual length of your dog's stay ({minimumStay}-day minimum) · +{holidayUpcharge * 100}% on holidays
            {data.dogs.length > 1 && ` · ${multiDogDiscount * 100}% off each additional dog`}
            {' '}· Final invoice at pickup
          </div>
          {cancellationPolicy && (
            <div className="cost-note">Cancellation policy: {formatCancellationPolicy(cancellationPolicy)}. A request can be withdrawn free until it's confirmed.</div>
          )}
        </div>
      )}
      {askMeetGreet && (
        <MeetGreetFields value={data.meetGreet} onChange={v => onChange('meetGreet', v)} errors={meetGreetProblems} />
      )}
      <Field label="Notes (medications, special instructions)">
        <textarea value={data.notes} onChange={e => onChange('notes', e.target.value)} rows={4} placeholder="Any instructions we should know for this stay..." />
      </Field>
      <div className="step-actions">
        <button className="btn-secondary" onClick={onBack}>Back</button>
        <button className="btn-primary" onClick={() => validate() && onNext()} disabled={!isComplete}>Continue</button>
      </div>
    </div>
  );
}

function StepWaiver({ onNext, onBack }) {
  return (
    <div className="step">
      <h2 className="step-title">Boarding Agreement</h2>
      <RequiredLegend />
      <p className="waiver-intro">Please read each section carefully before signing.</p>
      <div className="waiver-scroll">
        {WAIVER_SECTIONS.map((s, i) => (
          <div key={i} className="waiver-section">
            <div className="waiver-section-title">{s.title}</div>
            <p>{s.body}</p>
          </div>
        ))}
      </div>
      <div className="step-actions">
        <button className="btn-secondary" onClick={onBack}>Back</button>
        <button className="btn-primary" onClick={onNext}>I Have Read the Agreement</button>
      </div>
    </div>
  );
}

function StepSign({ data, onChange, onSubmit, onBack, ownerName, submitting }) {
  const [errors, setErrors] = useState({});
  function getErrors() {
    const e = {};
    if (!data.agreed) e.agreed = 'You must check this box to proceed';
    if (!data.signature.trim()) e.signature = 'Please type your full legal name';
    else if (data.signature.trim().toLowerCase() !== ownerName.trim().toLowerCase()) {
      e.signature = 'Signature must match the name you entered on step 1';
    }
    return e;
  }
  function validate() {
    const e = getErrors();
    setErrors(e);
    return Object.keys(e).length === 0;
  }
  // Greyed out only while genuinely incomplete (box unchecked, signature
  // blank) - a filled-in but mismatched signature stays clickable so the
  // "must match" message can actually be seen.
  const isComplete = data.agreed && !!data.signature.trim();
  return (
    <div className="step">
      <h2 className="step-title">Sign & Submit</h2>
      <RequiredLegend />
      <div className="sign-confirm">
        <label className="checkbox-label">
          <input type="checkbox" checked={data.agreed} onChange={e => onChange('agreed', e.target.checked)} />
          <span>I have read the Bayview Boarding agreement in full and agree to its terms on behalf of myself and my dog.<RequiredMark /></span>
        </label>
        {errors.agreed && <div className="field-error">{errors.agreed}</div>}
      </div>
      <Field label="Electronic Signature — type your full legal name exactly as entered on step 1" required error={errors.signature}>
        <input value={data.signature} onChange={e => onChange('signature', e.target.value)} placeholder={ownerName || 'Your full legal name'} className="signature-input" />
      </Field>
      <p className="esign-note">
        Typing your name above constitutes your electronic signature and is legally binding under the federal E-SIGN Act and California's Uniform Electronic Transactions Act (UETA).
      </p>
      <div className="step-actions">
        <RequiredLegend bottom />
        <button className="btn-secondary" onClick={onBack}>Back</button>
        <button className="btn-primary" onClick={() => validate() && onSubmit()} disabled={submitting || !isComplete}>
          {submitting ? 'Saving...' : 'Submit Agreement'}
        </button>
      </div>
    </div>
  );
}

function Confirmation({ stay, onNewBooking, dateChange }) {
  return (
    <div className="step confirmation">
      <div className="confirm-icon">✓</div>
      <h2>Request received, {stay.owner_name?.split(' ')[0]}!</h2>
      <p>
        We've received your {dateChange ? 'date change request' : 'booking request'} and signed agreement for <strong>{stay.dog_name}</strong>.
        We'll review it and text you within 24 hours to confirm it - or let you know if we can't
        accommodate it.{dateChange && ' Until then, your original booking stays as it is.'}
      </p>
      <div className="confirm-blocks">
        <div className="confirm-block">
          <div className="confirm-block-label">Drop-off</div>
          <div className="confirm-block-date">{formatDate(stay.check_in)}</div>
          <div className="confirm-block-time">{stay.drop_time?.slice(0,5)}</div>
        </div>
        <div className="confirm-arrow">→</div>
        <div className="confirm-block">
          <div className="confirm-block-label">Pick-up</div>
          <div className="confirm-block-date">{formatDate(stay.check_out)}</div>
          <div className="confirm-block-time">{stay.pickup_time?.slice(0,5)}</div>
        </div>
      </div>
      {stay.estimated_cost && (
        <div className="cost-estimate">
          <span>Estimated cost</span>
          <strong>${formatMoney(stay.estimated_cost)}</strong>
          <CostBreakdown breakdown={stay.cost_breakdown} multiDogDiscount={stay.multi_dog_discount} />
          <div className="cost-note">Final invoice at pickup</div>
        </div>
      )}
      <p className="confirm-sub">We'll be in touch if we have any questions. Thanks for your patience!</p>
      <button className="btn-secondary" onClick={onNewBooking}>Book Another Stay</button>
    </div>
  );
}

// The wrapper App.js actually lazy-loads - same props/JSX shape as what
// used to be inline in App()'s own render (the `else` branch of
// pageContent), just relocated so it can be its own chunk. App.js still
// owns all the real state (form, step, submitted, etc.) and the pricing
// settings (rate/minimumStay/multiDogDiscount/holidayUpcharge/vets) -
// this component is pure presentation/step-routing over what it's given.
export default function BookingFlow({
  onTitleClick, step, setStep, submitted, form, onChange, vets,
  multiDogDiscount, rate, minimumStay, holidayUpcharge, cancellationPolicy,
  onSubmit, submitting, currentStay, onNewBooking, dateChange,
}) {
  return (
    <>
      <Header onTitleClick={onTitleClick} />
      <main className="main">
        {!submitted ? (
          <>
            <Progress step={step} />
            {step === 0 && (
              <StepOwner
                data={form}
                onChange={onChange}
                onNext={() => setStep(1)}
                vetOptions={vetDropdownOptions(vets)}
                multiDogDiscount={multiDogDiscount}
              />
            )}
            {step === 1 && (
              <StepDates
                data={form}
                onChange={onChange}
                onNext={() => setStep(step + 1)}
                onBack={() => setStep(0)}
                rate={rate}
                minimumStay={minimumStay}
                multiDogDiscount={multiDogDiscount}
                holidayUpcharge={holidayUpcharge}
                cancellationPolicy={cancellationPolicy}
                dateChange={dateChange}
              />
            )}
            {step === 2 && <StepWaiver onNext={() => setStep(step + 1)} onBack={() => setStep(step - 1)} />}
            {step === 3 && <StepSign data={form} onChange={onChange} onSubmit={onSubmit} onBack={() => setStep(step - 1)} ownerName={form.ownerName} submitting={submitting} />}
          </>
        ) : (
          <Confirmation stay={currentStay} onNewBooking={onNewBooking} dateChange={dateChange} />
        )}
      </main>
    </>
  );
}
