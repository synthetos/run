import type { JobReportSummary } from '../types.ts';

export type Block = JobReportSummary['blocks'][number];

/** A long run of the same problem must not crowd out a different one later in the file. */
export function keepBlock(blocks: Block[], { line, message, rule }: Block): void {
  if (blocks.length === 8) {
    if (blocks.some(b => b.rule === rule)) return;
    const repeat = blocks.findIndex((b, i) => blocks.findIndex(first => first.rule === b.rule) !== i);
    if (repeat < 0) return;
    blocks.splice(repeat, 1);
  }
  blocks.push({ line, message, rule });
}
