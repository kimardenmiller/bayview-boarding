import { dogAnswerLines, formatDate, formatTime12h } from '../calc';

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
