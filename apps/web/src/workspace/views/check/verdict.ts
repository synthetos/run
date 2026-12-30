import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import type { JobSnapshot } from '../../jobUi.ts';
import { spindleToolChoice } from '../../advisorState.ts';
import { runTools } from '../../run/reviewedRun.ts';
import { toolLegend } from '../../../preview/toolSlots.ts';

export function reviewed(job: JobSnapshot | null, hash: string): boolean {
  return job !== null && job.hash === hash && job.phase !== 'loading' && job.phase !== 'blocked' && job.report?.blocked === false;
}

type Missing = { number: number | null; label: string } | null;
const cache = new WeakMap<PreviewResult, { table: typeof runTools.value; choice: number | null; missing: Missing }>();

/** Only cutting spans count. Never rescan a long path on a position update. */
export function missingCutter(result: PreviewResult): Missing {
  if (result.segments === null) return { number: null, label: 'Tool size not known' };
  const table = runTools.value;
  const choice = spindleToolChoice.value;
  const prior = cache.get(result);
  if (prior?.table === table && prior.choice === choice) return prior.missing;
  const { entries } = toolLegend(result.tools, result.sourceLines, result.segments, table, choice);
  const absent = entries.find(e => !e.known || !table.some(t => t.number === e.number && t.tool.geometry.diameter > 0));
  const number = absent?.number ?? null;
  const missing = absent ? { number, label: number === null ? 'Tool size not known' : 'T' + number + ' is not in the Library' } : null;
  cache.set(result, { table, choice, missing });
  return missing;
}
