/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { activeJob } from '../../jobModel.ts';
import { jobStep, uiLevel } from '../../jobWorkflow.ts';
import { placementCut, stockWarning } from '../placementCut.ts';
import { jobChecks, JobDetails } from '../run/fileDetails.tsx';
import { MoreRow } from '../run/MoreRow.tsx';
import { SideView } from './SideView.tsx';
import { checkTime, feedStatus, spare } from './checkFacts.ts';

type Props = { result: PreviewResult; onView: (view: string) => void; travel: string | null };
const pages = ['Summary','Operations','Details'] as const;
const mm = (n: number) => Number(n.toFixed(2));

function Geometry({ result }: Pick<Props,'result'>) {
  const job = activeJob.value;
  if (!job) return null;
  const { cut, margins, zero, preview } = placementCut(job);
  if (!cut || !margins || preview !== result) return null;
  return <>
    <SideView job={job} cuts={result.facts.depths ?? []} zeroZ={zero.z}/>
    <div class="check-stat">Cut area <strong>{mm(cut.maxX-cut.minX)} × {mm(cut.maxY-cut.minY)} mm</strong></div>
    {!stockWarning(job) && !result.summary.blocked && result.summary.counts.warn === 0 &&
      <div class="check-stat">To spare <strong>{spare(margins)}</strong></div>}
  </>;
}

function Summary({ result, onView }: Props) {
  const stock = stockWarning(activeJob.value);
  const rows = jobChecks(result,result.facts,stock);
  return <div data-preview="summary" aria-label="The file check">
    <ul class="job-checks">{rows.slice(0,-1)}</ul>
    {stock && <button type="button" class="small" onClick={() => { jobStep.value = 'zero'; }}>Go to Zero</button>}
    <Geometry result={result}/>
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
  const page = advanced ? tab : 'Summary';
  const detail = <JobDetails result={props.result} facts={props.result.facts} tab={page} travel={props.travel}/>;
  return <div class="check-card">
    {advanced && <div class="seg" role="group" aria-label="File details">
      {pages.map(p => <button type="button" key={p} aria-pressed={tab===p} class={tab===p?'selected':''} onClick={() => select(p)}>{p}</button>)}
    </div>}
    {page === 'Summary' ? <Summary {...props}/> : detail}
    {!advanced && <MoreRow step="check" label="operations, details">{detail}</MoreRow>}
  </div>;
}
