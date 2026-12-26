import { useState } from 'react';
import { dogAnswerLines, formatDate, formatTime12h, formatIntakeLine } from '../calc';

// A dog's Behaviors/Feeding/Recall answers (Dec 23, 2026) on a stay card
// or the Clients dog list. `prefix` names the dog on a multi-dog card.
export function DogAnswers({ dog, prefix = '' }) {
  return (
    <div className="dog-answers">
      {dogAnswerLines(dog).map(line => (
        <div className="stay-meta" key={line.label}>
          {prefix}{line.label}: {line.flagged ? <strong className="dog-answer-flagged">{line.text}</strong> : line.text}
        </div>
      ))}
    </div>
  );
}

// A dog's intake screening score (Dec 26, 2026) on a request card:
// "Intake score: 72 / 100" and a See breakdown link listing each line
// that took points off, both as saved at submission. Admin-only guidance.
// A stay from before the score existed shows "Not scored".
export function IntakeScore({ dog, prefix = '', suffix = '' }) {
  const [open, setOpen] = useState(false);
  if (dog.intake_score == null) {
    return <div className="stay-meta intake-score">{prefix}Intake score: Not scored</div>;
  }
  const lines = Array.isArray(dog.intake_breakdown) ? dog.intake_breakdown : [];
  return (
    <div className="stay-meta intake-score">
      <span>{prefix}Intake score: {dog.intake_score} / 100{suffix}</span>{' '}
      <button type="button" className="link-btn" onClick={() => setOpen(o => !o)}>
        {open ? 'Hide breakdown' : 'See breakdown'}
      </button>
      {open && (
        <ul className="intake-breakdown">
          {lines.length > 0
            ? lines.map((l, i) => <li key={i}>{formatIntakeLine(l)}</li>)
            : <li>Nothing taken off.</li>}
        </ul>
      )}
    </div>
  );
}

// A new owner's meet-and-greet choices, at the top of their request card.
export function MeetGreetTimes({ options }) {
  if (!Array.isArray(options) || options.length === 0) return null;
  return (
    <div className="stay-meta meet-greet-times">
      Meet and greet (new client): {options.map((o, i) => (
        <span key={i}>{i > 0 ? ' or ' : ''}{formatDate(o.date)}{o.time ? ` at ${formatTime12h(o.time)}` : ''}</span>
      ))}
    </div>
  );
}
