/** @jsxImportSource preact */
/** Where an operation runs in the file, each of its feeds, and every reason behind its result (Advanced). */
import type { FeedRegime } from '@synthetos/advisor';
import type { AdvisorRow } from '../../advisorModel.ts';
import { lineRange, mm, plainReason, plural, spaced, time } from './format.ts';
import { goodPlan } from './results.ts';

const KIND_TEXT: Readonly<Record<FeedRegime['kind'], string>> = { plunge: 'Plunges', ramp: 'Ramps', cut: 'Cuts' };

function regimeText(r: FeedRegime): string {
  const feed = r.feed === null ? 'no feed set' : `${spaced(r.feed)} mm/min`;
  return `${KIND_TEXT[r.kind]} at ${feed}: ${mm(r.mm)}, ${r.seconds === null ? 'not timed' : time(r.seconds)}${r.kind === 'cut' ? '' : `, ${plural(r.moves, 'move', 'moves')}`}.`;
}

export function OperationDetails({ row }: { readonly row: AdvisorRow }) {
  const { spans, regimes } = row.operation.summary;
  const plan = goodPlan(row);
  return <div class="analyze-op-details">
    <p data-advisor="spans">{spans.map((x) => lineRange(x.fromLine, x.toLine)).join(', then ').replace(/, then L/g, ', then l')}.</p>
    <ul class="rows" data-advisor="regimes">{regimes.map((r) => <li key={`${r.kind}-${r.feed}`} data-regime={r.kind}>{regimeText(r)}</li>)}</ul>
    {plan?.comparison ? <ul class="rows">{plan.comparison.reasons.map((reason) => <li key={reason}>{plainReason(reason)}</li>)}</ul> : null}
  </div>;
}
