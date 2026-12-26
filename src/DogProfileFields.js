import { supabase } from './supabase';
import { calcAge, todayISO } from './calc';
import Field, { RequiredLegend } from './Field';
import resizeImage from './resizeImage';

// A dog's profile fields (name, photos, breed, DOB, spay/neuter, a
// weight, a Behaviors group - aggression, other behaviors, recall,
// hiking, house training - then feeding (+ extras counts) and health,
// then medications; the Behaviors group/feeding added Dec 23, 2026, the
// intake score's questions Dec 26, 2026) - moved out of BookingFlow's dog page (Oct 30,
// 2026) so My Stays' profile editor asks exactly the same questions the
// same way. Its own module, like Field/CostBreakdown, so neither lazy
// chunk has to import the other. `onField(field, value)` sets one field
// of `dog`; `showName` is false in My Stays, where a dog's name isn't
// editable (see the portal function's updateDog).
export default function DogProfileFields({ dog, onField, errors, showName = true }) {
  const age = calcAge(dog.dob);

  // Any number of photos (Sept 21, 2026, on request; multiple since
  // Sept 22, 2026, also on request) - never blocks Continue either way,
  // whether an upload is still in flight or fails outright (see
  // dogIsComplete/dogProfileErrors, deliberately unchanged). Each
  // selected file gets an instant local preview (createObjectURL),
  // independent of its own upload actually finishing - no need to wait
  // on a signed URL just to show the owner their own just-picked files
  // (the bucket is private anyway, so there's no signed URL to fetch
  // even after upload completes), and it works even if the upload
  // itself fails. Files upload one at a time (not in parallel) so each
  // one's own onField call sees the previous one's result already
  // applied, rather than racing on this closure's now-stale `dog.photos`.
  async function handlePhotoChange(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    let photos = dog.photos.concat(files.map(file => ({
      path: null, previewUrl: URL.createObjectURL(file), uploading: true, error: null,
    })));
    const startAt = dog.photos.length;
    onField('photos', photos);

    for (let i = 0; i < files.length; i++) {
      const form = new FormData();
      // Shrunk first (Nov 3, 2026) - see resizeImage.
      form.append('file', await resizeImage(files[i]));
      const { data: result, error: fnError } = await supabase.functions.invoke('dog-photos', { body: form });
      const failed = fnError || result?.error;
      photos = photos.map((p, j) => j !== startAt + i ? p : {
        ...p, uploading: false,
        path: failed ? null : result.path,
        error: failed ? "Couldn't upload this photo." : null,
      });
      onField('photos', photos);
    }
  }

  function removePhoto(i) {
    onField('photos', dog.photos.filter((_, j) => j !== i));
  }

  return (
    <>
      <RequiredLegend />
      {showName && (
        <Field label="Dog's Name" error={errors.name} required>
          <input value={dog.name} onChange={e => onField('name', e.target.value)} placeholder="e.g., Buddy" />
        </Field>
      )}
      <Field label="Photos (optional)">
        {dog.photos.length > 0 && (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
            {dog.photos.map((p, i) => (
              <div key={i} style={{ position: 'relative' }}>
                <img
                  src={p.previewUrl}
                  alt={`${dog.name || 'Dog'} #${i + 1}`}
                  className="dog-photo-thumb dog-photo-thumb--lg"
                  style={{ opacity: p.uploading ? 0.6 : 1 }}
                />
                <button
                  type="button"
                  aria-label={`Remove photo ${i + 1}`}
                  onClick={() => removePhoto(i)}
                  style={{ position: 'absolute', top: -7, right: -7, width: 20, height: 20, borderRadius: '50%', border: 'none', background: '#C0392B', color: '#fff', fontSize: '0.72rem', lineHeight: '20px', padding: 0, cursor: 'pointer' }}
                >×</button>
                {p.uploading && <div style={{ fontSize: '0.7rem', color: '#938A7E', marginTop: 2 }}>Uploading...</div>}
                {p.error && <div className="field-error" style={{ fontSize: '0.72rem', marginTop: 2 }}>{p.error}</div>}
              </div>
            ))}
          </div>
        )}
        <input type="file" accept="image/*" multiple aria-label="Photos (optional)" onChange={handlePhotoChange} />
      </Field>
      <Field label="Breed" error={errors.breed} required>
        <input value={dog.breed} onChange={e => onField('breed', e.target.value)} placeholder="e.g., Golden Retriever" />
      </Field>
      <Field label="Date of Birth" error={errors.dob} required>
        <input type="date" value={dog.dob} max={todayISO()} onChange={e => onField('dob', e.target.value)} />
        {age && <div style={{ fontSize: '0.78rem', color: '#7D9B76', marginTop: 4 }}>Age: {age}</div>}
      </Field>
      <Field label="Spayed / Neutered?" error={errors.spayNeuter} required>
        <select aria-label="Spayed / Neutered?" value={dog.spayNeuter} onChange={e => onField('spayNeuter', e.target.value)}>
          <option value="">Select one</option>
          <option value="yes">Yes</option>
          <option value="no">No (over 1 year)</option>
          <option value="under1">Not yet (under 1 year)</option>
        </select>
      </Field>
      <Field label="How much does your dog weigh, in pounds?" error={errors.weightLbs} required>
        <NumberBox label="Weight in pounds" value={dog.weightLbs} onChange={v => onField('weightLbs', v)} step="any" />
      </Field>
      <h3 className="dog-section-heading">Behaviors</h3>
      <Field label="Any aggression history toward people or dogs?" error={errors.aggressionHistory} required>
        <YesNo name="Aggression history" value={dog.aggressionHistory} onChange={v => onField('aggressionHistory', v)} />
      </Field>
      {dog.aggressionHistory === 'yes' && (
        <Field label="Please describe" error={errors.aggressionDetail} required>
          <textarea aria-label="Aggression details" value={dog.aggressionDetail} onChange={e => onField('aggressionDetail', e.target.value)} rows={3} placeholder="Describe any known triggers or incidents" />
        </Field>
      )}
      <Field
        label={<strong>Please tell us about any other behaviors we should know about.</strong>}
        hint={<em>For example, slipping out of doors or gates, pulling hard on a leash, counter surfing, or barking when guests arrive or when left alone. It's important that we know about any of these behaviors so we can plan ahead. If there are none, please type "None."</em>}
        error={errors.behaviors}
        required
      >
        <textarea aria-label="Other behaviors" value={dog.behaviors} onChange={e => onField('behaviors', e.target.value)} rows={3} placeholder="What happens, and what helps?" />
      </Field>
      <Field label="Does your dog come reliably when called, well enough for off-leash hikes?" error={errors.recall} required>
        <YesNo name="Recall" value={dog.recall} onChange={v => onField('recall', v)} />
      </Field>
      <Field label="Tell us more about your dog's recall, and about any other commands your dog responds to." error={errors.recallDetail} required>
        <textarea aria-label="Recall details" value={dog.recallDetail} onChange={e => onField('recallDetail', e.target.value)} rows={2} placeholder="e.g., Comes right away at home, but not around squirrels or other dogs. Knows sit, stay, down, and leave it." />
      </Field>
      <Field label="How many miles can your dog hike on a vigorous hike?" error={errors.hikeMiles} required>
        <NumberBox label="Hike miles" value={dog.hikeMiles} onChange={v => onField('hikeMiles', v)} step="0.5" />
      </Field>
      <Field label="Is your dog reliably house trained?" error={errors.houseTrained} required>
        <YesNo name="House trained" value={dog.houseTrained} onChange={v => onField('houseTrained', v)} />
      </Field>
      <Field
        label="Does your dog eat more than just kibble?"
        hint="Extras include toppers, fresh or refrigerated food, or supplements."
        error={errors.eatsExtras}
        required
      >
        <div className="field-note"><em>Extras beyond plain kibble typically carry a small daily per-ingredient charge. We'll confirm your extras before we book your stay.</em></div>
        <YesNo name="Feeding extras" value={dog.eatsExtras} onChange={v => onField('eatsExtras', v)} />
      </Field>
      {dog.eatsExtras === 'yes' && (
        <>
          <Field label="How many refrigerated or fresh food ingredients?" error={errors.freshFoodCount} required>
            <NumberBox label="Refrigerated ingredients" value={dog.freshFoodCount} onChange={v => onField('freshFoodCount', v)} />
          </Field>
          <Field label="How many toppers or supplements?" error={errors.topperCount} required>
            <NumberBox label="Toppers or supplements" value={dog.topperCount} onChange={v => onField('topperCount', v)} />
          </Field>
        </>
      )}
      {dog.eatsExtras === 'yes' && (
        <Field label="Please describe the feeding routine, including ingredients and how often." error={errors.feedingDetail} required>
          <textarea aria-label="Feeding routine" value={dog.feedingDetail} onChange={e => onField('feedingDetail', e.target.value)} rows={3} />
        </Field>
      )}
      <Field label="Any health conditions or heat sensitivity?" error={errors.healthConcerns} required>
        <YesNo name="Health conditions" value={dog.healthConcerns} onChange={v => onField('healthConcerns', v)} />
      </Field>
      {dog.healthConcerns === 'yes' && (
        <Field label="Please describe" error={errors.healthDetail} required>
          <textarea aria-label="Health details" value={dog.healthDetail} onChange={e => onField('healthDetail', e.target.value)} rows={3} placeholder="Describe any conditions, limitations, or sensitivities" />
        </Field>
      )}
      <Field label="How many medications does your dog take?" error={errors.medicationCount} required>
        <NumberBox label="Number of medications" value={dog.medicationCount} onChange={v => onField('medicationCount', v)} />
      </Field>
    </>
  );
}

// A number box for the intake score's answers (Dec 26, 2026). 0 is a
// valid answer; `step` is "1" for counts, "0.5" for hiking miles.
function NumberBox({ label, value, onChange, step = '1' }) {
  return (
    <input
      type="number" min="0" step={step} inputMode={step === '1' ? 'numeric' : 'decimal'}
      aria-label={label} value={value} onChange={e => onChange(e.target.value)}
    />
  );
}

// Two side-by-side checkboxes, Yes and No, that act as one answer (Dec 24,
// 2026, on request - replaced a Yes/No dropdown). Checking one unchecks
// the other; unchecking the checked one clears the answer. `name` labels
// the group for screen readers (and tests).
function YesNo({ name, value, onChange }) {
  return (
    <div className="yes-no" role="group" aria-label={name}>
      {[['yes', 'Yes'], ['no', 'No']].map(([v, label]) => (
        <label key={v}>
          <input type="checkbox" checked={value === v} onChange={e => onChange(e.target.checked ? v : '')} />
          {label}
        </label>
      ))}
    </div>
  );
}
