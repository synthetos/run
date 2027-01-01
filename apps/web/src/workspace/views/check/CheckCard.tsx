/** @jsxImportSource preact */
import { blockedFile, BlockedFile } from './BlockedFile.tsx';
import { ACTIVE_JOB_PHASES } from '../../jobUi.ts';
import { useState } from 'preact/hooks';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { activeJob } from '../../jobModel.ts';
import { plannedJob } from '../../zeroAdoption.ts';
import { uiLevel } from '../../jobWorkflow.ts';
import { placementCut, stockWarning } from '../placementCut.ts';
import { jobChecks, JobDetails } from '../run/fileDetails.tsx';
import type { ToolColorView } from '../../../preview/useToolColors.ts';
import { rgb } from '../../../preview/ToolLegend.tsx';
import { MoreRow, moreOpen } from '../run/MoreRow.tsx';
import { SideView } from './SideView.tsx';
import { checkTime, feedStatus, spare } from './checkFacts.ts';

type Props = { snapshot?: import('../../jobUi.ts').JobUi['snapshot']; ranges?: import('../../spindleReadout.ts').SpindleRanges | null; job?: import('../../jobUi.ts').JobSnapshot | null; tools?: ToolColorView; result: PreviewResult; onView: (view: string) => void; travel: string | null };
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
    {margins.radius !== null && !stockWarning(job) && !result.summary.blocked && result.summary.counts.warn === 0 &&
      <div class="check-stat">To spare <strong>{spare(margins)}</strong></div>}
  </>;
}

type ToolColor = (n: number | null) => string;
function Summary({ snapshot=null, result, onView, color, job, ranges }: Props & {color: ToolColor}) {
  const feed = feedStatus();
  const active = ACTIVE_JOB_PHASES.has(job?.phase ?? '');
  const rows = jobChecks(result, result.facts, null, { snapshot, job: job ?? null, ranges: ranges ?? null, onView: active ? undefined : onView });
  return <div data-preview="summary" aria-label="The file check">
    <ul class="job-checks">{rows.slice(0,-1)}</ul>
    <div class="check-measures">
      <Geometry color={color} result={result}/>
      <div class="check-stat">Time <strong>{checkTime(result)}</strong></div>
    </div>
    <ul class="job-checks check-tools">{rows.at(-1)}</ul>
    <div class="check-feeds">
      <div>{feed === 'Not checked. Optional.' ? 'Feeds and speeds: not checked' : <>Feeds and speeds<small>{feed}</small></>}</div>
      <button type="button" class="small" data-action="advisor-open" onClick={() => onView('analyze')}>Check feeds</button>
    </div>
  </div>;
}

export function CheckCard(props: Props) {
  const advanced = uiLevel.value.value === 'advanced';
  const [tab, select] = useState<typeof pages[number]>('Summary');
  const page = advanced || moreOpen('check') ? tab : 'Summary';
  const { tools, result } = props;
  if (blockedFile(result)) return <BlockedFile result={result} job={props.job ?? null}/>;
  const color = (tool: number | null) => {
    const slot = tools?.entries.find(e => e.number === tool)?.slot;
    return slot === undefined ? 'var(--carve-cut)' : rgb(tools?.palette[slot]);
  };
  function revealMeasures(button: HTMLButtonElement) {
    const measures = button.closest('.check-card')?.querySelector('.check-measures');
    if (measures && !measures.getClientRects().length) select('Details');
  }
  const tabs = <div class="seg" role="group" aria-label="File details">
    {pages.map(p => <button type="button" key={p} aria-pressed={tab===p} class={tab===p?'selected':''} onClick={() => select(p)}>{p}</button>)}
  </div>;
  return <div class="check-card">
    {advanced ? tabs : <MoreRow step="check" onOpen={revealMeasures} label="operations, details">{tabs}</MoreRow>}
    {page === 'Summary' ? <Summary {...props} color={color}/> :
      <>{page==='Details' && <Geometry color={color} result={result}/>}
      <JobDetails result={result} color={color} facts={result.facts} tab={page} travel={props.travel}/></>}
  </div>;
}
