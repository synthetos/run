/**
 * The tool radius Place job's margins add (placeMargins.ts): the largest radius among the tools that cut the open
 * file, looked up in the tool table (the tool chosen in Analyze counts for the cuts before the first tool change).
 * Null when any cutting tool's size is not known: a margin is never widened by a guess. Pure.
 */
import type { PreviewResult } from '../gcode-worker/pipeline.ts';
import type { ToolTableEntry } from '../preview/activeTool.ts';
import { toolLegend } from '../preview/toolSlots.ts';

export function cutToolRadius(result: Pick<PreviewResult, 'tools' | 'sourceLines' | 'segments'>, table: readonly ToolTableEntry[], spindleTool: number | null): number | null {
  if (result.segments === null) return null;
  const { entries } = toolLegend(result.tools, result.sourceLines, result.segments, table, spindleTool);
  if (entries.length === 0 || entries.some((e) => !e.known || e.number === null)) return null;
  let r = 0;
  for (const e of entries) {
    const d = table.find((t) => t.number === e.number)?.tool.geometry.diameter;
    if (d === undefined || !(d > 0)) return null;
    r = Math.max(r, d / 2);
  }
  return r;
}

import { toolSpans } from '../preview/toolSlots.ts';
import { SEGMENT } from '@synthetos/gcode-view';

type Preview = Pick<PreviewResult, 'tools' | 'sourceLines' | 'segments'>;
type Path = NonNullable<Preview['segments']>;
interface Span { start: number; end: number; radius: number }

function visit(path: Path, spans: Span[], take: (x: number, y: number, r: number) => void) {
  const { kinds, vertices } = path;
  for (const { start, end, radius } of spans) {
    for (let i = Math.max(1, start); i < end; i++) {
      if (kinds[i] !== SEGMENT.FEED && kinds[i] !== SEGMENT.ARC) continue;
      const v = i * 3;
      take(vertices[v - 3]!, vertices[v - 2]!, radius);
      take(vertices[v]!, vertices[v + 1]!, radius);
    }
  }
}

function envelope(path: Path, spans: Span[]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  visit(path, spans, (x, y, r) => {
    minX = Math.min(minX, x - r);
    maxX = Math.max(maxX, x + r);
    minY = Math.min(minY, y - r);
    maxY = Math.max(maxY, y + r);
  });
  const distances = new Map<string, number>();
  function radial(cx: number, cy: number) {
    const key = cx + ',' + cy;
    const cached = distances.get(key);
    if (cached !== undefined) return cached;
    let far = 0;
    visit(path, spans, (x, y, r) => { far = Math.max(far, Math.hypot(cx - x, cy - y) + r); });
    if (distances.size >= 6) distances.clear();
    distances.set(key, far);
    return far;
  }
  return minX === Infinity ? null : { minX, maxX, minY, maxY, radial };
}

// Cache by immutable preview and tool table. A status report must never rescan a job.
const cache = new WeakMap<Preview, { table: readonly ToolTableEntry[]; tool: number | null; box: ReturnType<typeof envelope> }>();
export function toolEnvelope(result: Preview, table: readonly ToolTableEntry[], tool: number | null) {
  const path = result.segments;
  if (!path) return null;
  const last = cache.get(result);
  if (last?.table === table && last.tool === tool) return last.box;
  const known = cutToolRadius(result, table, tool) !== null;
  const spans = toolSpans(result.tools, result.sourceLines, tool);
  const vertex = (line: number) => path.lineToVertex[line] ?? path.kinds.length;
  const box = known ? envelope(path, spans.map((s, i) => ({
    start: vertex(s.start),
    end: vertex(spans[i + 1]?.start ?? result.sourceLines.length),
    radius: (table.find(t => t.number === s.tool)?.tool.geometry.diameter ?? 0) / 2,
  }))) : null;
  cache.set(result, { table, tool, box });
  return box;
}
