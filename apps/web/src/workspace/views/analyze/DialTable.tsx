/** @jsxImportSource preact */
/** The router's dial positions and their speeds: filled evenly, each one editable (dialSpread.ts). */
import { useLayoutEffect } from 'preact/hooks';
import type { AdvisorFields } from '../../advisorModel.ts';
import { AnswerField } from './AnswerField.tsx';
import { dialRows, dialText, editedRows, evenSpread } from './dialSpread.ts';
import { grouped } from './format.ts';

export function DialTable({ fields, onSave }: { readonly fields: AdvisorFields; readonly onSave: (dial: string) => void }) {
  const rows = dialRows(fields);
  const saved = (fields['dial'] ?? '').trim() !== '';
  // What the table shows is what is saved, also for a range answered before the table filled itself.
  useLayoutEffect(() => { if (!saved && rows.length > 0) onSave(dialText(rows)); }, [saved, rows.length]);
  if (rows.length === 0) return null;
  const typed = editedRows(fields);
  const names = rows.filter((_, i) => typed[i]).map(row => row.setting);
  const low = Number(fields['minRpm']), high = Number(fields['maxRpm']);
  const outside = rows.some(({ rpm }) => !(rpm >= low && rpm <= high));
  const reset = () => onSave(dialText(rows.map((row, i) => ({ ...row, rpm: evenSpread(fields, rows.length)[i]?.rpm ?? row.rpm }))));
  return <div class="dial-table" role="group" aria-label="Dial positions">
    <ol>
      {rows.map((row, i) => <li key={i}>
        <span aria-hidden="true">{row.setting}</span>
        <AnswerField bare name={`dial-${row.setting}`} label={`Position ${row.setting} (rpm)`} value={Number.isFinite(row.rpm) ? row.rpm : null}
          min={low} max={high} positive changed={typed[i] === true} error={`${grouped(String(low))} to ${grouped(String(high))}`}
          save={rpm => onSave(dialText(rows.map((r, at) => at === i ? { ...r, rpm } : r)))} />
      </li>)}
    </ol>
    <div class="dial-foot">
      <p data-analyze="dial-note" class={outside ? 'field-error' : undefined}>{outside ? 'Keep each dial speed within the spindle speed range.'
        : names.length === 0 ? 'Spread evenly from lowest to highest. Change any value to match your router.'
        : `Position ${names.join(', ')} set by you.`}</p>
      {names.length > 0 ? <button type="button" class="small" data-action="dial-reset" onClick={reset}>Reset to even spread</button> : null}
    </div>
  </div>;
}
