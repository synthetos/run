/** @jsxImportSource preact */
import { MoreArrow } from '../run/MoreRow.tsx';
import { LaterBlocks, showBlock, type Blocks } from './LaterBlocks.tsx';
import { useState } from 'preact/hooks';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { lineText } from '../../../gcode-worker/lines.ts';
import type { JobSnapshot } from '../../jobUi.ts';
import { CheckRow } from '../../ui.ts';
import { zeroTooHighFor } from '../../run/zeroTooHigh.ts';
import { boardVerdict } from '../run/fileDetails.tsx';
import { num } from '../../status.ts';

export function blockedFile(result: PreviewResult | null) {
  return result?.summary.blocked === true;
}

function findings(result: PreviewResult, job: JobSnapshot | null): Blocks {
  const report = job?.hash === result.hash && job.phase === 'blocked' ? job.report : null;
  if (!report?.blocked || !report.blocks.length) return result.summary.blocks ?? [];
  // A board report is bounded. Keep later preview findings available under More.
  const extra = (result.summary.blocks ?? []).filter(f =>
    !report.blocks.some(b => b.line === f.line && b.rule === f.rule));
  const blocks = [...report.blocks, ...extra];
  // As on Run, a rejected move cannot pass its F on to the next line.
  const inhibited = report.blocks.find(b => b.rule === 'inhibited-axis');
  if (!inhibited) return blocks;
  return [inhibited, ...blocks.filter(b => b.rule !== 'inhibited-axis' &&
    !(b.rule === 'feed-not-set' && b.line > inhibited.line))];
}

export function BlockedFile({ result, job }: { result: PreviewResult; job: JobSnapshot | null }) {
  const blocks = findings(result, job);
  const { warnings = [] } = result.summary;
  const first = blocks[0];
  const line = first?.line ?? 0;
  const numbered = line > 0 && line <= result.fileLines;
  return <div class="blocked-file" data-preview="summary">
    <strong data-check="verdict" class="tone-danger">
      <span aria-hidden="true">⚠ </span>{numbered ? 'Line ' + line + ' stops this file' : 'The check stopped this file.'}
    </strong>
    {numbered && <code>{lineText(result.bytes, result.spans, line - 1)}</code>}
    {zeroTooHighFor(job, result)
      ? <ul class="job-checks">{boardVerdict(job, result.hash)}</ul>
      : first?.message.split(' Fix: ').map(part => <p>{part}</p>)}
    {numbered && first && <button type="button" class="small" onClick={() => showBlock(first)}>Show in the G-code</button>}
    {warnings.length > 0 && <ul class="job-checks">{warnings.map(f => <CheckRow tone="warn" attr="warn" label={f.message}/>)}</ul>}
    <OtherFindings blocks={blocks} line={line}/>
  </div>;
}

function OtherFindings({ blocks, line }: { blocks: Blocks; line: number }) {
  const [open, setOpen] = useState(false);
  if (blocks.length < 2) return null;
  const remaining = blocks.length - 1;
  const later = line > 0 && blocks.slice(1).every(f => f.line > line);
  const count = later ? new Set(blocks.slice(1).map(f => f.line)).size : remaining;
  return <>
      <button type="button" class="link" aria-expanded={open} onClick={() => setOpen(!open)}>
        <MoreArrow/> More · {num(count)} {later ? (count === 1 ? 'line after it' : 'lines after it') : (count === 1 ? 'finding' : 'findings')}
      </button>
      {open && <LaterBlocks blocks={blocks}/>}
  </>;
}
