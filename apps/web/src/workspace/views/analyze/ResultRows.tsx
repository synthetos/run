/** @jsxImportSource preact */
import type { AdvisorRow } from '../../advisorModel.ts';
import { machineInput } from '../../advisorState.ts';
import { Mark } from './Mark.tsx';
import { resultRows, suggestion } from './results.ts';

export function ResultRows({ row, material }: { readonly row: AdvisorRow; readonly material: string }) {
  const rows = resultRows(row, material, machineInput.value.machine?.spindle.dial ?? []);
  const advice = suggestion(row);
  return <>
    <ul class="rows analyze-results" data-advisor="results">
      {rows.map((r) => <li key={r.key} data-result={r.key}>
        <span>{r.label}{r.words === null ? null : <small>{r.words}</small>}</span>
        <span class="analyze-result-value">{r.value === '' ? null : <b>{r.value}</b>}{r.unit === '' ? null : <i>{r.unit}</i>}{r.mark === null ? null : <Mark kind={r.mark} />}</span>
      </li>)}
    </ul>
    {advice === null ? null : <p data-advisor="suggestion">{advice}</p>}
  </>;
}
