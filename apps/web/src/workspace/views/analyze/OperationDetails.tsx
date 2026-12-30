/** @jsxImportSource preact */
/** Where an operation runs in the file, each of its feeds, and every reason behind its result (Advanced). */
import type { FeedRegime } from '@synthetos/advisor';
import type { AdvisorRow } from '../../advisorModel.ts';
import { lineRange, mm, plural, time, whole } from './format.ts';
import { goodPlan } from './results.ts';

const KIND_TEXT: Readonly<Record<FeedRegime['kind'], string>> = { plunge: 'Plunges', ramp: 'Ramps', cut: 'Cuts' };

function regimeText(r: FeedRegime): string {
  const feed = r.feed === null ? 'no feed set' : `${whole(r.feed)} mm/min`;
  return `${KIND_TEXT[r.kind]} at ${feed}: ${mm(r.mm)}, ${r.seconds === null ? 'not timed' : time(r.seconds)}${r.kind === 'cut' ? '' : `, ${plural(r.moves, 'move', 'moves')}`}.`;
}

export function OperationDetails({ row }: { readonly row: AdvisorRow }) {
  const { spans, regimes } = row.operation.summary;
  const plan = goodPlan(row);
  const inputs = plan?.provenance.placeholderInputs ?? [];
  return <div class="analyze-op-details">
    <p data-advisor="spans">{spans.map((x) => lineRange(x.fromLine, x.toLine)).join(', then ').replace(/, then L/g, ', then l')}.</p>
    <ul class="rows" data-advisor="regimes">{regimes.map((r) => <li key={`${r.kind}-${r.feed}`} data-regime={r.kind}>{regimeText(r)}</li>)}</ul>
    {plan?.comparison ? <ul class="rows">{plan.comparison.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul> : null}
    {inputs.length > 0 ? <p class="fine">Placeholder inputs: {inputs.join(', ')}.</p> : null}
  </div>;
}
