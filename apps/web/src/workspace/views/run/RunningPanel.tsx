/** @jsxImportSource preact */
import type { FileFacts } from '../../../gcode-worker/fileFacts.ts';
import { duration, type JobSnapshot, type JobUi } from '../../jobUi.ts';
import { feedText } from '../jobStatusProgress.ts';

export function Wells({ first, second }: { first: [string,string,string]; second: [string,string,string] }) {
  return <dl class="run-wells">{[first,second].map(([label,id,value]) =>
    <div key={id}><dt>{label}</dt><dd data-job={id}>{value}</dd></div>)}</dl>;
}

export function elapsed(ui: JobUi) {
  return ui.elapsedMs === null ? 'Not started' : duration(ui.elapsedMs / 1000);
}

export interface StatusFacts {
  job: JobSnapshot;
  ui: JobUi;
  line: string | null;
  units: string;
  facts?: FileFacts | undefined;
}

function currentOperation(job: JobSnapshot, facts?: FileFacts) {
  const at = job.phase === 'running' ? job.executing?.line : undefined;
  let op;
  if (facts && at !== undefined) for (const heading of facts.operations) {
    if (heading.line > at) break;
    op = heading;
  }
  const next = at === undefined ? null : facts?.toolChanges.find(c => c.line > at);
  return { op, next };
}

function currentTool(ui: JobUi, facts?: FileFacts) {
  const tool = ui.snapshot?.live.tool;
  const run = typeof tool === 'number' ? facts?.toolRuns.filter(r => r.tool === tool) : undefined;
  const speed = run?.length === 1 && run[0]?.speeds.length === 1 ? run[0].speeds[0] : undefined;
  return { tool,speed,single:run?.length === 1 };
}

export function RunningPanel({job, ui, line, units, facts}: StatusFacts) {
  const { op,next } = currentOperation(job, facts);
  const { tool,speed,single } = currentTool(ui, facts);
  const remaining = job.executing === null || job.remainingSeconds === null ? 'Unknown' : duration(job.remainingSeconds);
  return <div class="run-data">
    {op && <strong class="run-operation">Cutting: {op.name}</strong>}
    <Wells first={['Elapsed','elapsed',elapsed(ui)]} second={['Remaining, estimate','remaining',remaining]} />
    <dl class="job-facts">
      {line && <div><dt>Line</dt><dd data-job="line">{line}</dd></div>}
      <div><dt>Feed, actual / programmed</dt><dd data-job="feed">{feedText(ui.snapshot,units)}</dd></div>
      {single && <div><dt>Tool</dt><dd>T{tool}{speed !== undefined && ' · '+speed+' rpm'}</dd></div>}
      {next && <div><dt>Next</dt><dd>Tool change{next.tool !== null && ' to T'+next.tool}, line {next.line}</dd></div>}
    </dl>
  </div>;
}
