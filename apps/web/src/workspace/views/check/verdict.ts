import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import type { JobSnapshot } from '../../jobUi.ts';
import { spindleToolChoice } from '../../advisorState.ts';
import { runTools } from '../../run/reviewedRun.ts';
import { UNNAMED_TOOL } from '../../../preview/activeTool.ts';
import { NO_TOOL_CHOSEN, NO_TOOL_NAMED, toolLegend, type LegendEntry } from '../../../preview/toolSlots.ts';
import { toolFocus } from '../../toolNumbers.ts';

export function reviewed(job: JobSnapshot | null, hash: string): boolean {
  return job !== null && job.hash === hash && job.phase !== 'loading' && job.phase !== 'blocked' && job.report?.blocked === false;
}

/** Where Run's list leads for a tool it does not know: the Library for a named one, the tool question in Analyze for an unnamed one. */
const WAYS = { named: { id: 'tools', label: 'Library' }, unnamed: { id: 'analyze', label: 'Choose the tool' } } as const;
export type MissingToolWay = (typeof WAYS)[keyof typeof WAYS] | null;
export type MissingTool = { readonly number: number | null; readonly label: string; readonly way: MissingToolWay } | null;
const cache = new WeakMap<PreviewResult, { table: typeof runTools.value; choice: number | null; missing: MissingTool }>();

/** Only cutting spans count. Never rescan a long path on a position update. */
export function missingCutter(result: PreviewResult): MissingTool {
  if (!result.segments) return { number: null, label: 'Tool size not known', way: null };
  const table = runTools.value;
  const choice = spindleToolChoice.value;
  const prior = cache.get(result);
  if (prior?.table === table && prior.choice === choice) return prior.missing;
  const { entries } = toolLegend(result.tools, result.sourceLines, result.segments, table, choice);
  const absent = entries.find(e => !e.known || !table.some(t => t.number === e.number && t.tool.geometry.diameter > 0));
  const missing = absent ? missingTool(absent) : null;
  cache.set(result, { table, choice, missing });
  return missing;
}

function missingTool({ number, label }: LegendEntry): MissingTool {
  if (number !== null) return { number, label: 'T' + number + ' is not in the Library', way: WAYS.named };
  // A change that gives no T number at all puts in some other tool: the one in the spindle says nothing about it.
  return { number, label: 'Tool size not known', way: label === NO_TOOL_NAMED ? null : WAYS.unnamed };
}

const questions = new WeakMap<PreviewResult, string | null>();

/** The question for a file that cuts without naming the tool, or null. The answer is picked in the Check card. */
export function spindleQuestion(result: PreviewResult): string | null {
  if (!result.segments) return null;
  let question = questions.get(result);
  if (question === undefined) {
    const { entries } = toolLegend(result.tools, result.sourceLines, result.segments, []);
    question = !entries.some(e => e.label === NO_TOOL_CHOSEN) ? null
      : result.tools.tools.includes(UNNAMED_TOOL) ? 'The file does not name a tool.' : 'Which tool is in the spindle?';
    questions.set(result, question);
  }
  return question;
}

/** Follows the way. The Library opens at the number, on a draft: only the person's own Save adds a tool. */
export function openMissingTool(missing: MissingTool, onView: ((view: 'analyze' | 'tools') => void) | undefined): void {
  if (!missing?.way) return;
  if (missing.number !== null) toolFocus.value = missing.number;
  onView?.(missing.way.id);
}
