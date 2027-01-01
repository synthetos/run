import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildTimeline, prepareTimeline, SEGMENT, type SegmentList } from '@synthetos/gcode-view';
import { describe, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { fileKey } from '../src/preview/gcodeList.ts';
import { bytesText, textHash } from '../src/workspace/jobUi.ts';
import { type FileFacts, SAMPLES } from '../src/workspace/samples.ts';

// Captured from workspace/samples.ts before moving its scan into the worker.
const empty: FileFacts = { toolChanges: [], programStops: [], toolRuns: [], tools: [], spindle: [], operations: [] };
const original: Record<string, FileFacts> = {
  '16-e088-queued.nc': { ...empty, toolChanges: [{ line: 2, tool: 1 }], tools: [1], spindle: [1000], toolRuns: [{ tool: 1, speeds: [1000] }] },
  '18-m6-tool-change.nc': { ...empty, toolChanges: [{ line: 2, tool: 2 }], tools: [2], spindle: [8000], toolRuns: [{ tool: 2, speeds: [8000] }] },
  '19-clean-job.nc': { ...empty, toolChanges: [{ line: 5, tool: 1 }], tools: [1], spindle: [12000], toolRuns: [{ tool: 1, speeds: [12000] }] },
  'test-square.nc': { ...empty, spindle: [16000], toolRuns: [{ tool: null, speeds: [16000] }] },
  'mounting-plate.nc': {
    ...empty,
    stock: { line: 3, width: 200, depth: 140, thickness: 6.35 },
    toolChanges: [{ line: 6, tool: 5 }, { line: 44, tool: 1 }], tools: [1, 5], spindle: [10000, 18000],
    toolRuns: [{ tool: 5, speeds: [10000] }, { tool: 1, speeds: [18000] }],
    operations: [{ line: 5, name: 'Drill mounting holes' }, { line: 41, name: 'Clear the centre pocket' }, { line: 302, name: 'Cut out with tabs' }],
  },
};

const cam = fileURLToPath(new URL('../../../test-fixtures/cam/', import.meta.url));
const fixtures = [
  ...readdirSync(cam).filter(name => name.endsWith('.nc')).map(name => ({ name, bytes: new Uint8Array(readFileSync(cam + name)) })),
  ...SAMPLES.map(sample => ({ name: sample.name, bytes: new TextEncoder().encode(sample.text()) })),
  { name: 'all-bytes.nc', bytes: Uint8Array.from({ length: 256 }, (_, i) => i) },
];

// Independent reference from 3f3ba08a. In particular arcs always use F.
function oldTimeline(list: SegmentList, feeds: Float32Array, rapid: number) {
  const { vertices: v, kinds, lineToVertex: lines } = list;
  const durations = new Float32Array(kinds.length);
  for (let i = 0; i < lines.length - 1; i++) {
    const f = feeds[i] ?? 0;
    const feed = Number.isFinite(f) && f > 0 ? f : 1000;
    for (let k = Math.max(1, lines[i]!); k < lines[i + 1]!; k++) {
      const kind = kinds[k]! & 0x7f;
      if (kind === SEGMENT.BREAK) continue;
      const b = 3 * k;
      const length = Math.hypot(v[b]! - v[b - 3]!, v[b + 1]! - v[b - 2]!, v[b + 2]! - v[b - 1]!);
      durations[k] = length / (kind === SEGMENT.RAPID ? rapid : feed) * 60;
    }
  }
  return buildTimeline(durations);
}

it('times an arc at the programmed feed even when the rapid rate is much faster', async () => {
  const list = {
    vertices: Float32Array.of(0, 0, 0, 3, 4, 0),
    kinds: Uint8Array.of(SEGMENT.BREAK, SEGMENT.ARC),
    lineToVertex: Uint32Array.of(0, 2),
  };
  expect((await prepareTimeline(list, Float32Array.of(60), 600)).total).toBe(5);
});

it.each([
  ['G0 X9 Y3 Z4', null],
  ['G0 X9 Y3 Z4\nG1 X2 Y5 Z-1 F90', { minX: 2, maxX: 9, minY: 3, maxY: 5, minZ: -1, maxZ: 4 }],
  ['G0 X-5 Y8\nG1 X3 Y2 F90\nG1 X1 Y4\nG0 X50', { minX: -5, maxX: 3, minY: 2, maxY: 8, minZ: 0, maxZ: 0 }],
] as const)('pins the worker cut bounds for %s', (text, bounds) => {
  const { result } = analyseBytes(new TextEncoder().encode(text), { dialect: 'tinyg-en', mode: 'full' });
  expect(result.segments!.cut).toEqual(bounds);
});

describe('preview result carries the values previously computed by the page', () => {
  it.each(fixtures)('$name', async ({ name, bytes }) => {
    const { result } = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' });
    const text = bytesText(bytes);
    expect(result.text).toBe(text);
    expect(result.hash).toBe(textHash(text));
    expect(fileKey(name, bytes, result.hash)).toBe(fileKey(name, bytes));
    const { depths, ...originalFacts } = result.facts;
    expect(originalFacts).toEqual(original[name] ?? empty);
    expect(depths).toBeDefined();
    for (const cut of depths ?? []) {
      expect(cut.z).toBeGreaterThanOrEqual(result.segments!.cut!.minZ);
      expect(cut.z).toBeLessThanOrEqual(result.segments!.cut!.maxZ);
    }
    const segments = result.segments!;
    const timeline = await prepareTimeline(segments, result.feeds, 1240);
    expect(timeline).toEqual(oldTimeline(segments, result.feeds, 1240));
  });
});

it('yields inside a long move and preserves every cumulative duration', async () => {
  const count = 50_000;
  const list = {
    vertices: Float32Array.from({ length: 3 * count }, (_, i) => i % 57),
    kinds: Uint8Array.from({ length: count }, (_, i) => i % 4),
    lineToVertex: Uint32Array.of(0, 0, count),
  };
  const feeds = Float32Array.of(0, 840);
  let turns = 0;
  const timeline = await prepareTimeline(list, feeds, 1297, { budgetMs: 0, yieldToHost: async () => { turns++; } });
  expect(turns).toBeGreaterThan(1);
  expect(timeline).toEqual(oldTimeline(list, feeds, 1297));
});

it('cancels during a run of empty lines without publishing a partial timeline', async () => {
  const controller = new AbortController();
  const list = { vertices: new Float32Array(), kinds: new Uint8Array(), lineToVertex: new Uint32Array(50_000) };
  const pending = prepareTimeline(list, new Float32Array(), undefined, {
    signal: controller.signal, budgetMs: 0, yieldToHost: async () => { controller.abort(); },
  });
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
});
