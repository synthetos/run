/** @jsxImportSource preact */
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { decimalDraft, type DecimalOptions } from './decimalDraft.ts';

export interface FieldProps extends DecimalOptions {
  readonly label: string;
  readonly unit?: string;
  readonly error: string;
  readonly changed?: boolean;
}

interface ReadoutProps extends FieldProps {
  readonly size?: 'static' | 'drawing' | 'analyze' | 'big';
  readonly width?: number;
  readonly left?: number;
  readonly top?: number;
}

function display(text: string): string {
  const [whole, fraction] = text.split('.');
  const grouped = whole?.replace(/\B(?=(\d{3})+(?!\d))/g, '\u2009').replace(/^-/, '−');
  return fraction === undefined ? grouped ?? '' : grouped + '.' + fraction;
}

export function DecimalControl(props: ReadoutProps & { readonly row?: boolean }) {
  const id = useId();
  const [, redraw] = useState(0);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // Removing thousands separators on focus resets the browser's selection.
  useLayoutEffect(() => { if (focused) inputRef.current?.select(); }, [focused]);
  const draft = useMemo(() => decimalDraft(() => redraw(n => n + 1)), []);
  useLayoutEffect(() => draft.cancel, [draft]);
  const field = draft.bind(props);
  const size = props.row ? 'row' : props.size ?? 'static';
  const value = focused || field.invalid ? field.text : display(field.text);
  const input = <input ref={inputRef} type="text" inputmode="decimal" value={value} min={props.min} max={props.max} step={props.step}
    disabled={props.disabled} aria-invalid={field.invalid} aria-describedby={field.invalid ? id : undefined}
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
      if (e.isComposing) return;
      if (props.step && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        field.nudge(e.key === 'ArrowUp' ? 1 : -1);
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        field.commit();
      }
    }} />;
  return <div class="decimal-field" data-size={size}
    data-width={props.width} data-left={props.left} data-top={props.top}>
    <label data-changed={props.changed || undefined}>
      <span class="decimal-label">{props.label}{props.changed && <span> · changed</span>}</span>
      <span class="decimal-value" data-digits={Math.max(value.length, 1)}
        data-reserve={props.unit ? 4 + props.unit.length * 10 : 0}>{input}{props.unit && <span>{props.unit}</span>}</span>
    </label>
    {field.invalid && <span id={id} class="field-error" role="alert">{props.error}</span>}
  </div>;
}

export function ReadoutField(props: ReadoutProps) {
  return <DecimalControl {...props} />;
}
