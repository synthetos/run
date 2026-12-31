import { planEstimate } from '../../analysisState.ts';
import { partialReview } from '../../advisorModel.ts';
import { advisorRows } from '../../advisorState.ts';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import type { Margins } from '../../placeMargins.ts';
import { time } from '../analyze/format.ts';

export function checkTime(result: PreviewResult) {
  const held = planEstimate.value;
  if (held?.preview === result && held.estimate?.ok) return 'About '+duration(held.estimate.seconds, Math.round);
  const seconds = result.analysis.knownFeedSeconds;
  return seconds > 0 ? 'At least '+duration(seconds, Math.floor) : 'Not known yet';
}

export function spare(m: Margins) {
  const edges = ['left','right','front','back'] as const;
  const edge = edges.reduce((a,b) => m[a]<m[b] ? a : b);
  const label = m[edge].toFixed(1);
  if (m.rim !== undefined) return label+' mm at the edge';
  return label+' mm '+(edges.every(e => m[e].toFixed(1) === label) ? 'each side' : 'at the '+edge);
}

export function feedStatus() {
  const rows = advisorRows.value;
  const partial = partialReview(rows);
  if (partial) return partial;
  if (!rows.length || rows.some(r => r.problem || !r.plan?.ok || !r.plan.comparison || r.plan.provenance.placeholder)) return 'Not checked. Optional.';
  const count = rows.filter(r => r.plan?.ok && r.plan.comparison?.verdict !== 'within').length;
  return count ? 'Checked. '+count+' to look at.' : 'Checked. All in range.';
}

function duration(seconds: number, round: (n: number) => number) {
  return seconds >= 600 ? round(seconds/60)+' min' : time(seconds);
}
