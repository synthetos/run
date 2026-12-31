/** @jsxImportSource preact */
/** One answer from a few, all in view. Saved when pressed. */
export type Option = readonly [value: string, text: string];

export function Choice({ name, label, value, options, onPick }: {
  readonly name: string; readonly label: string; readonly value: string; readonly options: readonly Option[]; readonly onPick: (value: string) => void;
}) {
  return <div class="seg analyze-choice" role="group" aria-label={label} data-advisor-field={name}>
    {options.map(([v, text]) => <button key={v} type="button" data-value={v} class={v === value ? 'selected' : undefined}
      aria-pressed={v === value} onClick={() => onPick(v)}>{text}</button>)}
  </div>;
}

/** A label on the left and its answers on the right. */
export function Row({ label, children }: { readonly label: string; readonly children?: preact.ComponentChildren }) {
  return <div class="analyze-row"><span class="analyze-row-label">{label}</span><div class="analyze-row-answers">{children}</div></div>;
}
