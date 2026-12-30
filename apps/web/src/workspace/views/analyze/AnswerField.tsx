/** @jsxImportSource preact */
/**
 * A number answer that may still be empty. It has the shared readout well's look (readout-field.css) and the shared
 * draft (fields/decimalDraft.ts): saved after a short pause, on blur or on Enter. `bare` is a cell of the dial table.
 */
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { decimalDraft, type DecimalOptions } from '../fields/decimalDraft.ts';
import { grouped } from './format.ts';

export interface AnswerProps extends Omit<DecimalOptions, 'value'> {
  /** The saved answer's key, for tests and links. */
  readonly name: string;
  readonly label: string;
  readonly value: number | null;
  readonly unit?: string;
  /** Shown in the empty well: where to find the answer. */
  readonly empty?: string;
  readonly error: string;
  readonly width?: number;
  readonly changed?: boolean;
  readonly bare?: boolean;
}

function Unit({ text }: { readonly text: string | undefined }) {
  return text === undefined ? null : <span>{text}</span>;
}

export function AnswerField(props: AnswerProps) {
  const id = useId();
  const [, redraw] = useState(0);
  const [focused, setFocused] = useState(false);
  const draft = useMemo(() => decimalDraft(() => redraw(n => n + 1)), []);
  const well = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => draft.cancel, [draft]);
  // Focus drops the thousands spaces, which clears the browser's own selection: select again, so typing replaces.
  useLayoutEffect(() => { if (focused) well.current?.select(); }, [focused]);
  const field = draft.bind({ ...props, value: props.value ?? NaN });
  const typed = field.text === 'NaN' ? '' : field.text;
  const value = focused || field.invalid ? typed : grouped(typed);
  const unit = value === '' && props.empty !== undefined ? undefined : props.unit;
  const input = <input ref={well} type="text" inputmode="decimal" value={value} placeholder={props.empty}
    aria-label={props.bare ? props.label : undefined} data-advisor-field={props.name}
    aria-invalid={field.invalid} aria-describedby={field.invalid ? id : undefined}
    onFocus={() => setFocused(true)}
    onInput={e => field.edit(e.currentTarget.value)}
    onBlur={e => {
      // A modal returns focus to its opener. Keep the literal draft and caret
      // through that round trip, including a trailing decimal point.
      if (e?.relatedTarget && e.relatedTarget instanceof Element && e.relatedTarget.closest('[aria-modal="true"]')) return;
      setFocused(false);
      field.blur();
    }}
    onKeyDown={e => {
      if (e.isComposing || e.key !== 'Enter') return;
      e.preventDefault();
      field.commit();
    }} />;
  const error = field.invalid ? <span id={id} class="field-error" role="alert">{props.error}</span> : null;
  if (props.bare) return <div class="dial-cell" data-changed={props.changed || undefined}>{input}{error}</div>;
  return <div class="decimal-field" data-size="analyze" data-width={props.width}>
    <label>
      <span class="decimal-label">{props.label}</span>
      <span class="decimal-value" data-digits={Math.max(value.length, 1)} data-reserve={unit ? 4 + unit.length * 10 : 0}>
        {input}<Unit text={unit} />
      </span>
    </label>
    {error}
  </div>;
}
