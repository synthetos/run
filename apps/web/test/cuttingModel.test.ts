import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import type { Material } from '@synthetos/library';
import { cuttingRows, type CuttingInput } from '../src/workspace/insight/cuttingModel.ts';
import { cuttingList } from '../src/workspace/insight/MachineInsight.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';

const material = {
  id: 'pine', name: 'Pine',
  cutting: [{ toolMaterial: 'carbide', vc: { value: { min: 200.49, max: 450.5 } }, chipload: { value: { kind: 'factor', min: 0.01, max: 0.02 } } }],
} as unknown as Material;
const input: CuttingInput = {
  toolNumber: 1, toolLive: true, fileTool: 2, tools: SEED_TOOLS, materialId: material.id, material,
  vel: 12.5, feed: 5, inches: true, spindleOn: null, sps: NaN, fileSpeed: 10000,
};

it('keeps raw inch conversion and file rpm, rounding only the reference label', () => {
  const r = cuttingRows(input);
  expect(r.feed).toEqual({ from: 'moving', mmMin: 317.5 });
  expect(r.spindle).toEqual({ from: 'file', rpm: 10000 });
  expect(r.chipLoad?.value).toBe(317.5 / 20000);
  expect(r.surface?.reference).toBe('range 200–451 m/min');
  expect(r.reference?.vc).toEqual({ min: 200.49, max: 450.5 });
  const html = renderToString(cuttingList(r) as never);
  expect([...html.matchAll(/data-insight-row="([^"]+)"/g)].map(m => m[1])).toEqual(['tool', 'spindle', 'feed', 'chip', 'surface']);
});

it('prefers the tool target over a material range and keeps a zero feed', () => {
  const own = { materialRef: { id: material.id, version: 1 }, fz: 0.08, vc: 300.5, source: 'user' as const, note: '' };
  const tools = [{ number: 1, tool: { ...SEED_TOOLS[0]!.tool, cuttingData: [own] } }];
  const r = cuttingRows({ ...input, tools, vel: Infinity, feed: 0 });
  expect(r.feed).toEqual({ from: 'programmed', mmMin: 0 });
  expect(r.chipLoad).toMatchObject({ value: 0, verdict: 'light', rubbing: true });
  expect(r.surface?.reference).toBe('tool data 301 m/min');
});

it('lists missing spindle, tool and stock fixes in order without guessing a speed or feed', () => {
  const r = cuttingRows({ ...input, vel: NaN, feed: Infinity, fileSpeed: null, toolNumber: 12, materialId: null });
  expect(r).toMatchObject({ spindle: null, feed: null, tool: null, chipLoad: null, surface: null, reference: null });
  expect(r.missing).toEqual([
    { text: 'Spindle speed not known: the board does not report it.', fix: null },
    { text: 'Tool T12 isn’t in your tool table.', fix: { kind: 'tool', number: 12, label: 'Add T12' } },
    { text: 'No material set for this job.', fix: { kind: 'step', step: 'stock', label: 'Stock & workholding' } },
  ]);
});
