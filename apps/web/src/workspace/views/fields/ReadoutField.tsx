/** @jsxImportSource preact */
import { useId, useLayoutEffect, useMemo, useState } from 'preact/hooks';
import { decimalDraft, type DecimalOptions } from './decimalDraft.ts';
import '../../../styles/readout-field.css';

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

const px = (value?: number) => value === undefined ? undefined : value + 'px';

function display(text: string): string {
  const [whole, fraction] = text.split('.');
  const grouped = whole?.replace(/\B(?=(\d{3})+(?!\d))/g, '\u2009').replace(/^-/, '−');
  return fraction === undefined ? grouped ?? '' : grouped + '.' + fraction;
}

export function DecimalControl(props: ReadoutProps & { readonly row?: boolean }) {
  const id = useId();
  const [, redraw] = useState(0);
  const [focused, setFocused] = useState(false);
  const draft = useMemo(() => decimalDraft(() => redraw(n => n + 1)), []);
  useLayoutEffect(() => draft.cancel, [draft]);
  const field = draft.bind(props);
  const size = props.row ? 'row' : props.size ?? 'static';
  const value = focused || field.invalid ? field.text : display(field.text);
  const input = <input type="text" inputmode="decimal" value={value} min={props.min} max={props.max} step={props.step}
    disabled={props.disabled} aria-invalid={field.invalid} aria-describedby={field.invalid ? id : undefined}
    onFocus={() => setFocused(true)}
    onInput={e => field.edit(e.currentTarget.value)}
    onBlur={() => { setFocused(false); field.blur(); }}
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
    style={{ width: px(props.width), left: px(props.left), top: px(props.top) }}>
    <label data-changed={props.changed || undefined}>
      <span class="decimal-label">{props.label}{props.changed && <span> · changed</span>}</span>
      <span class="decimal-value" style={{
        '--digits': String(Math.max(value.length, 1)),
        '--reserve': px(props.unit ? 4 + props.unit.length * 10 : 0),
      }}>{input}{props.unit && <span>{props.unit}</span>}</span>
    </label>
    {field.invalid && <span id={id} class="field-error" role="alert">{props.error}</span>}
  </div>;
}

export function ReadoutField(props: ReadoutProps) {
  return <DecimalControl {...props} />;
}
