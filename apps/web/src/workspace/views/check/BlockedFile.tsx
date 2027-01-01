/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { lineText } from '../../../gcode-worker/lines.ts';
import { goToSourceLine } from '../../analysisState.ts';
import { num } from '../../status.ts';

export function blockedFile(result: PreviewResult | null) {
  const host = typeof location === 'undefined' ? '' : location.hostname;
  return result?.summary.blocked && ['staging.run.synthetos.com', 'localhost', '127.0.0.1', '[::1]'].includes(host);
}

export function BlockedFile({ result }: { result: PreviewResult }) {
  const { blocks = [], warnings = [] } = result.summary;
  const first = blocks[0];
  const line = first?.line ?? 0;
  const numbered = line > 0 && line <= result.fileLines;
  return <div class="blocked-file" data-preview="summary">
    <strong data-check="verdict" class="tone-danger">
      <span aria-hidden="true">⚠ </span>{numbered ? 'Line ' + line + ' stops this file' : 'The check stopped this file.'}
    </strong>
    {numbered && <code>{lineText(result.bytes, result.spans, line - 1)}</code>}
    {first?.message.split(' Fix: ').map(part => <p>{part}</p>)}
    {numbered && <button type="button" class="small" onClick={() => goToSourceLine(line, first, true)}>Show in the G-code</button>}
    {warnings.map(f => <p class="tone-warn" data-check="warn">{f.message}</p>)}
    <OtherFindings blocks={blocks} line={line}/>
  </div>;
}

function OtherFindings({ blocks, line }: { blocks: NonNullable<PreviewResult['summary']['blocks']>; line: number }) {
  const [open, setOpen] = useState(false);
  if (blocks.length < 2) return null;
  const remaining = blocks.length - 1;
  const later = line > 0 && blocks.slice(1).every(f => f.line > line);
  const count = later ? new Set(blocks.slice(1).map(f => f.line)).size : remaining;
  return <>
      <button type="button" class="link" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? '⌃' : '⌄'} More · {num(count)} {later ? (count === 1 ? 'line after it' : 'lines after it') : (count === 1 ? 'finding' : 'findings')}
      </button>
      {open && blocks.slice(1).map(f => f.line > 0
        ? <button type="button" class="link" onClick={() => goToSourceLine(f.line, f, true)}>Line {f.line} · {f.message}</button>
        : <p>{f.message}</p>)}
  </>;
}
