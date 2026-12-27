import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildTimeline, programmedTiming, prepareTimeline } from '@synthetos/gcode-view';
import { describe, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { fileKey } from '../src/preview/gcodeList.ts';
import { cutBounds } from '../src/workspace/placeMargins.ts';
import { bytesText, textHash } from '../src/workspace/jobUi.ts';
import { type FileFacts, SAMPLES } from '../src/workspace/samples.ts';

// Captured from workspace/samples.ts before moving its scan into the worker.
const empty: FileFacts = { toolChanges: [], tools: [], spindle: [], operations: [] };
const original: Record<string, FileFacts> = {
  '16-e088-queued.nc': { ...empty, toolChanges: [{ line: 2, tool: 1 }], tools: [1], spindle: [1000] },
  '18-m6-tool-change.nc': { ...empty, toolChanges: [{ line: 2, tool: 2 }], tools: [2], spindle: [8000] },
  '19-clean-job.nc': { ...empty, toolChanges: [{ line: 5, tool: 1 }], tools: [1], spindle: [12000] },
  'test-square.nc': { ...empty, spindle: [16000] },
  'mounting-plate.nc': {
    toolChanges: [{ line: 5, tool: 5 }, { line: 43, tool: 1 }], tools: [1, 5], spindle: [10000, 18000],
    operations: [{ line: 4, name: 'Drill mounting holes' }, { line: 40, name: 'Clear the centre pocket' }, { line: 301, name: 'Cut out with tabs' }],
  },
};

const cam = fileURLToPath(new URL('../../../test-fixtures/cam/', import.meta.url));
const fixtures = [
  ...readdirSync(cam).filter(name => name.endsWith('.nc')).map(name => ({ name, bytes: new Uint8Array(readFileSync(cam + name)) })),
  ...SAMPLES.map(sample => ({ name: sample.name, bytes: new TextEncoder().encode(sample.text()) })),
  { name: 'all-bytes.nc', bytes: Uint8Array.from({ length: 256 }, (_, i) => i) },
];

describe('preview result carries the values previously computed by the page', () => {
  it.each(fixtures)('$name', async ({ name, bytes }) => {
    const { result } = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' });
    const text = bytesText(bytes);
    expect(result.text).toBe(text);
    expect(result.hash).toBe(textHash(text));
    expect(fileKey(name, bytes, result.hash)).toBe(fileKey(name, bytes));
    expect(result.facts).toEqual(original[name] ?? empty);
    const segments = result.segments!;
    expect(segments.cut).toEqual(cutBounds({ vertices: segments.vertices, kinds: segments.kinds }));
    const timeline = await prepareTimeline(segments, result.feeds, 1240);
    expect(timeline).toEqual(buildTimeline(programmedTiming(result.feeds, 1240).durations(segments)));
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
  expect(timeline).toEqual(buildTimeline(programmedTiming(feeds, 1297).durations(list)));
});

it('cancels during a run of empty lines without publishing a partial timeline', async () => {
  const controller = new AbortController();
  const list = { vertices: new Float32Array(), kinds: new Uint8Array(), lineToVertex: new Uint32Array(50_000) };
  const pending = prepareTimeline(list, new Float32Array(), undefined, {
    signal: controller.signal, budgetMs: 0, yieldToHost: async () => { controller.abort(); },
  });
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
});
