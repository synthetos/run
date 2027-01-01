import { unitsReady } from '../../../gcode-worker/fileUnits.ts';
import { missingCutter, reviewed } from '../check/verdict.ts';
import { plannedJob, zeroPress } from '../../zeroAdoption.ts';
import { stockWarning, zeroOnBoard } from '../placementCut.ts';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import type { PreviewParts } from '../../../preview/PreviewPanel.tsx';
import { sourceProblem } from '../../../projects/jobSource.ts';
import { activeJob, type Job } from '../../jobModel.ts';
import { jobUi, loadPlan, PHASE_TEXT, type JobUi } from '../../jobUi.ts';
import { JOB_STEPS, type JobStep } from '../../jobWorkflow.ts';
import type { WorkspaceModel } from '../../model.ts';
import { fileKey } from '../../../preview/gcodeList.ts';
import { blockedZero } from '../../blockedZero.ts';
import { boardZeroCheck } from '../../boardZeroCheck.ts';
import { stockPassed } from '../../passedSteps.ts';
import { zeroTooHighFor } from '../../run/zeroTooHigh.ts';
import { zeroAgain } from '../../zeroAgain.ts';

export type StepState = 'todo' | 'current' | 'done' | 'needs' | 'blocked';

function stockSize({ setup: { stock } }: Job): string {
  const size = stock.shape === 'round' ? `Ø${stock.diameter ?? stock.width}` : `${stock.width} × ${stock.depth}`;
  return `${size} × ${stock.thickness} mm`;
}

function placement(job: Job): string {
  const { datum } = job.placement;
  return zeroOnBoard(job) ?'machine’s work zero' : `${datum.corner.replaceAll('-', ' ')} · ${datum.height}`;
}

interface Indicator {
  value: string;
  state: Exclude<StepState, 'current'>;
}

function check(result: PreviewResult | null, job: Job | null, checked: boolean): Indicator {
  if (result?.summary.blocked) return { value: 'Blocked', state: 'blocked' };
  const missing = result && missingCutter(result);
  if (missing) return { value: missing.label, state: 'needs' };
  if (result && result.summary.counts.warn > 0) return { value: 'Review findings', state: 'needs' };
  if (sourceProblem(job)) return { value: 'Review the safety verdict', state: 'needs' };
  if (!result) return { value: 'Review the safety verdict', state: 'todo' };
  return { value: checked ? 'File checked' : 'File read', state: checked ? 'done' : 'todo' };
}

function checkStep(ui: JobUi, result: PreviewResult | null, job: Job | null): Indicator {
  if (ui.job && ui.job.hash === result?.hash) {
    if (ui.job.phase === 'blocked' || ui.job.report?.blocked) return { value: 'Blocked', state: 'blocked' };
    if (ui.job.phase === 'loading' && !result.summary.blocked) return { value: 'Checking…', state: 'todo' };
  }
  return check(result, job, result !== null && reviewed(ui.job, result.hash));
}

/** What is new in "Paused · a line was refused": the strip already says the first part. */
function phaseNews(phase: string): string {
  const said = PHASE_TEXT[phase] ?? phase;
  const news = said.split(' · ').at(-1) ?? said;
  return news.charAt(0).toUpperCase() + news.slice(1);
}

function execution(ui: JobUi, current: JobStep, finished: boolean): Indicator {
  if (ui.active || finished) {
    return { value: phaseNews(ui.job?.phase ?? 'running'), state: finished ? 'done' : 'todo' };
  }
  if (ui.connected) return { value: 'Review & start', state: 'todo' };
  return { value: 'Connect machine', state: current === 'run' ? 'blocked' : 'todo' };
}

/** The file states this stock and the job uses it. */
function statedStock({ setup: { stock } }: Job, result: PreviewResult | null): boolean {
  const stated = result?.facts?.stock;
  return stated !== undefined && stock.shape !== 'round' &&
    stated.width === stock.width && stated.depth === stock.depth && stated.thickness === stock.thickness;
}

/** Done while Run's own list says the board's zero matches the plan, or X, Y and Z were zeroed here in Run. */
function zeroState(job: Job | null, result: PreviewResult | null, name: string | null, board: JobUi['snapshot']): Indicator['state'] {
  if (!result || !job) return 'todo';
  if (stockWarning(job) || zeroTooHighFor(board?.job, result)) return 'needs';
  if (board === null) return 'todo';
  if (zeroPress.value !== null) return blockedZero(board.job, result) === null ? 'done' : 'needs';
  const saved = name === null ? null : loadPlan(fileKey(name, result.bytes, result.hash));
  return boardZeroCheck(board, saved, result.cutSystems).zero.state === 'match' ? 'done' : 'todo';
}

function zeroStep(job: Job | null, result: PreviewResult | null, name: string | null, ui: JobUi): Indicator {
  if (zeroAgain(ui, result)) return { value: 'Set it again', state: 'blocked' };
  const value = job && result && stockWarning(job) ? 'Cut past the edge' : job && placement(job);
  return { value: value ?? 'Choose datum', state: zeroState(job, result, name, ui.snapshot) };
}

function preparation(job: Job | null, result: PreviewResult | null, name: string | null, ui: JobUi): Record<'file' | 'stock' | 'zero', Indicator> {
  const stock = job !== null && (stockPassed(job) || statedStock(job, result));
  return {
    file: { value: name ?? 'None open', state: unitsReady(result) ? 'done' : 'todo' },
    stock: { value: job ? stockSize(job) : 'Define stock', state: stock ? 'done' : 'todo' },
    zero: zeroStep(job, result, name, ui),
  };
}

/** Navigation progress belongs to the open file. A receipt for an older file cannot finish this one. */
export function stepValues(parts: PreviewParts, model: WorkspaceModel | null, current: JobStep) {
  const job = plannedJob(activeJob.value);
  const result = parts.state.status === 'ready' ? parts.state.result : null;
  const ui = jobUi(model?.live.value ?? null);
  const finished = ui.job?.phase === 'done' && result !== null && result.hash === ui.job.hash;
  const values = {
    ...preparation(job, result, parts.state.fileName, ui),
    check: checkStep(ui, result, job),
    run: execution(ui, current, finished),
  };
  const steps = JOB_STEPS.map(item => {
    const { state, value } = values[item.id];
    const finding = state === 'needs' || state === 'blocked';
    const complete = (finished || (ui.active && item.id !== 'run')) && !finding;
    const selected = current === item.id && !finding;
    const mark: StepState = complete ? 'done' : selected ? 'current' : state;
    return { ...item, value, state: mark };
  });
  const index = JOB_STEPS.findIndex(item => item.id === current);
  const progress = finished ? 100 : result === null ? 10 : (index + 0.5) / steps.length * 100;
  return { steps, progress, changingTool: ui.job?.phase === 'toolChange' };
}
