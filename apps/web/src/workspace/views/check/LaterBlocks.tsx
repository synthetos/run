/** @jsxImportSource preact */
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { goToSourceLine } from '../../analysisState.ts';
import { num } from '../../status.ts';

const limit = 20;

export function LaterBlocks({blocks}: {blocks: NonNullable<PreviewResult['summary']['blocks']>}) {
  const omitted = blocks.length - 1 - limit;
  return <>
    {blocks.slice(1, 1 + limit).map(f => f.line > 0
      ? <button type="button" class="link" onClick={() => goToSourceLine(f.line, f, true)}>Line {f.line} · {f.message}</button>
      : <p>{f.message}</p>)}
    {omitted > 0 && <p>and {num(omitted)} more</p>}
  </>;
}
