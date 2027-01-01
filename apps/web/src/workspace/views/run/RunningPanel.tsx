/** @jsxImportSource preact */
import { activeToolAt } from '@synthetos/gcode';
import { currentFile } from '../../fileBridge.ts';
import { runTools } from '../../run/reviewedRun.ts';
import { toolLabel } from '../../tools/displayName.ts';
import type { FileFacts } from '../../../gcode-worker/fileFacts.ts';
import { duration, type JobSnapshot, type JobUi } from '../../jobUi.ts';
import { SpindleWell } from './breakpointStop.tsx';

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

/** The first line after `at` where the job waits for a person: a tool change or a program stop. */
function nextStop(facts: FileFacts, at: number): string | null {
  const change = facts.toolChanges.find(c => c.line > at);
  const stop = facts.programStops?.find(line => line > at);
  if (stop !== undefined && (!change || stop < change.line)) return 'Program stop, line '+stop;
  return change ? 'Tool change'+(change.tool === null ? '' : ' to T'+change.tool)+', line '+change.line : null;
}

function currentOperation(job: JobSnapshot, facts?: FileFacts) {
  const at = job.phase === 'running' || job.phase === 'paused' ? job.executing?.line : undefined;
  let op;
  if (facts && at !== undefined) for (const heading of facts.operations) {
    if (heading.line > at) break;
    op = heading;
  }
  const next = at === undefined || !facts ? null : nextStop(facts, at);
  const file = currentFile.value?.preview;
  const number = file && file.hash === job.hash && at !== undefined ? activeToolAt(file.tools, at) : null;
  return { op, next, tool: number ? toolLabel(number, runTools.value) : null };
}

export function RunningPanel({job, ui, facts}: StatusFacts) {
  const { op,next,tool } = currentOperation(job, facts);
  const remaining = job.executing === null || job.remainingSeconds === null ? 'Unknown' : duration(job.remainingSeconds);
  if (job.phase === 'breakpoint') return <div class="run-data">
    <dl class="run-wells"><SpindleWell job={job} ui={ui} /><div><dt>Remaining</dt><dd data-job="remaining">{remaining}</dd></div></dl>
  </div>;
  return <div class="run-data">
    {op && <strong class="run-operation">Cutting: {op.name}</strong>}
    <Wells first={['Elapsed','elapsed',elapsed(ui)]} second={['Remaining, estimate','remaining',remaining]} />
    {(tool || next) && <dl class="job-facts">
      {tool && <div><dt>Tool</dt><dd>{tool}</dd></div>}
      {next && <div><dt>Next</dt><dd>{next}</dd></div>}
    </dl>}
  </div>;
}
