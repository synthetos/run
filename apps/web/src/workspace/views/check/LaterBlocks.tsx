/** @jsxImportSource preact */
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { goToSourceLine } from '../../analysisState.ts';
import { num } from '../../status.ts';

import type { JobSnapshot } from '../../jobUi.ts';

type PreviewBlock = NonNullable<PreviewResult['summary']['blocks']>[number];
type BoardBlock = NonNullable<JobSnapshot['report']>['blocks'][number];
export type Blocks = readonly (PreviewBlock | BoardBlock)[];
const limit = 20;

export function showBlock(f: Blocks[number]) {
  goToSourceLine(f.line, 'severity' in f ? f : undefined, true);
}

export function LaterBlocks({blocks}: {blocks: Blocks}) {
  const omitted = blocks.length - 1 - limit;
  return <>
    {blocks.slice(1, 1 + limit).map(f => f.line > 0
      ? <button type="button" class="link" onClick={() => showBlock(f)}>Line {f.line} · {f.message}</button>
      : <p>{f.message}</p>)}
    {omitted > 0 && <p>and {num(omitted)} more</p>}
  </>;
}
