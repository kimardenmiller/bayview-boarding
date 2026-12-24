// A labeled form field wrapper (label + optional hint + children +
// error) - shared by both lazy-loaded chunks (BookingFlow.js's own
// steps, and AdminPanel.js's settings/billing-edit forms), split into
// its own tiny module (Sept 30, 2026, code-splitting) rather than
// living inside either one, so neither chunk has to import the other
// just for this.
//
// `required` adds a red asterisk after the label (Dec 24, 2026, on
// request - owner information screen and dog fields only for now).
export default function Field({ label, error, children, hint, required }) {
  return (
    <div className={`field${error ? ' field--error' : ''}`}>
      <label className="field-label">{label}{required && <RequiredMark />}</label>
      {hint && <div className="field-hint">{hint}</div>}
      {children}
      {error && <div className="field-error">{error}</div>}
    </div>
  );
}

export function RequiredMark() {
  return <span className="required-mark" aria-hidden="true"> *</span>;
}

// The legend that goes with RequiredMark, shown above the first field.
// `bottom` is the copy beside the Sign screen's Submit Agreement button.
export function RequiredLegend({ bottom = false }) {
  return (
    <p className={`required-legend${bottom ? ' required-legend--bottom' : ''}`}>
      <span className="required-mark">*</span> indicates a required field
    </p>
  );
}
