/** @jsxImportSource preact */
import { ACTIVE_JOB_PHASES } from '../../jobUi.ts';
import { openToolNumber } from '../../toolNumbers.ts';
import { missingCutter } from './verdict.ts';
import { useState } from 'preact/hooks';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { activeJob } from '../../jobModel.ts';
import { plannedJob } from '../../zeroAdoption.ts';
import { jobStep, uiLevel } from '../../jobWorkflow.ts';
import { placementCut, stockWarning } from '../placementCut.ts';
import { jobChecks, JobDetails } from '../run/fileDetails.tsx';
import type { ToolColorView } from '../../../preview/useToolColors.ts';
import { rgb } from '../../../preview/ToolLegend.tsx';
import { MoreRow, moreOpen } from '../run/MoreRow.tsx';
import { zeroTooHigh } from '../../run/zeroTooHigh.ts';
import { SideView } from './SideView.tsx';
import { checkTime, feedStatus, spare } from './checkFacts.ts';

type Props = { ranges?: import('../../spindleReadout.ts').SpindleRanges | null; job?: import('../../jobUi.ts').JobSnapshot | null; tools?: ToolColorView; result: PreviewResult; onView: (view: string) => void; travel: string | null };
const pages = ['Summary','Operations','Details'] as const;
const mm = (n: number) => Number(n.toFixed(2));

function Geometry({ result, color }: {result: PreviewResult; color: ToolColor}) {
  const job = plannedJob(activeJob.value);
  if (!job) return null;
  const { cut, margins, pathZero, preview } = placementCut(job);
  if (!cut || !margins || preview !== result) return null;
  return <>
    <SideView color={color} job={job} cuts={result.facts.depths ?? []} zeroZ={pathZero.z}/>
    <div class="check-stat">Cut area <strong>{mm(cut.maxX-cut.minX)} × {mm(cut.maxY-cut.minY)} mm</strong></div>
    {!stockWarning(job) && !result.summary.blocked && result.summary.counts.warn === 0 &&
      <div class="check-stat">To spare <strong>{margins.radius === null ? 'to the tool’s centre' : spare(margins)}</strong></div>}
  </>;
}

type ToolColor = (n: number | null) => string;
function Summary({ result, onView, color, job, ranges }: Props & {color: ToolColor}) {
  const missing = missingCutter(result);
  const number = missing?.number;
  const stock = stockWarning(plannedJob(activeJob.value));
  // The finding's own row then has the way to Zero.
  const tooHigh =job?.hash === result.hash && zeroTooHigh(job.report);
  const active = ACTIVE_JOB_PHASES.has(job?.phase ?? '');
  const rows = jobChecks(result, result.facts, stock, { job: job ?? null, ranges: ranges ?? null, onChooseTool: active ? undefined : () => onView('analyze') });
  return <div data-preview="summary" aria-label="The file check">
    <ul class="job-checks">{rows.slice(0,-1)}</ul>
    {number != null && !active &&<button type="button" class="link" onClick={() => { openToolNumber(number); onView('tools'); }}>Add T{number} to your tool table</button>}
    {stock && !tooHigh && <button type="button" class="small" onClick={() => { jobStep.value = 'zero'; }}>Go to Zero</button>}
    <Geometry color={color} result={result}/>
    <div class="check-stat">Time <strong>{checkTime(result)}</strong></div>
    <ul class="job-checks">{rows.at(-1)}</ul>
    <div class="check-feeds">
      <div>Feeds and speeds<small>{feedStatus()}</small></div>
      <button type="button" class="small" data-action="advisor-open" onClick={() => onView('analyze')}>Check feeds</button>
    </div>
  </div>;
}

export function CheckCard(props: Props) {
  const advanced = uiLevel.value.value === 'advanced';
  const [tab, select] = useState<typeof pages[number]>('Summary');
  const page = advanced || moreOpen('check') ? tab : 'Summary';
  const { tools, result } = props;
  const color = (tool: number | null) => {
    const slot = tools?.entries.find(e => e.number === tool)?.slot;
    return slot === undefined ? 'var(--carve-cut)' : rgb(tools?.palette[slot]);
  };
  const tabs = <div class="seg" role="group" aria-label="File details">
    {pages.map(p => <button type="button" key={p} aria-pressed={tab===p} class={tab===p?'selected':''} onClick={() => select(p)}>{p}</button>)}
  </div>;
  return <div class="check-card">
    {advanced ? tabs : <MoreRow step="check" label="operations, details">{tabs}</MoreRow>}
    {page === 'Summary' ? <Summary {...props} color={color}/> :
      <JobDetails result={result} color={color} facts={result.facts} tab={page} travel={props.travel}/>}
  </div>;
}
