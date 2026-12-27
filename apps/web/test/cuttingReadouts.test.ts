import type { Material } from '@synthetos/library';
import { expect, it } from 'vitest';
import { cuttingList } from '../src/workspace/insight/MachineInsight.ts';
import { cuttingRows } from '../src/workspace/insight/cuttingModel.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { byAttr, one, root, text } from './tree.ts';

function readouts(spindleOn: boolean) {
  const material = {
    id: 'pine', name: 'Pine',
    cutting: [{ toolMaterial: 'carbide', vc: { value: { min: 200, max: 450 } },
      chipload: { value: { kind: 'factor', min: 0.01, max: 0.02 } } }],
  } as unknown as Material;
  const rows = cuttingRows({
    toolNumber: 1, toolLive: true, fileTool: null, tools: SEED_TOOLS, materialId: material.id, material,
    vel: 500, feed: 500, inches: false, spindleOn, sps: 10000, fileSpeed: null,
  });
  return root(cuttingList(rows));
}

it('explains both missing measurements for a known tool with its spindle off', () => {
  const list = readouts(false);
  for (const id of ['chip', 'surface']) {
    const row = one(list, byAttr('data-insight-row', id));
    expect(text(one(row, byAttr('class', 'insight-value')))).toBe('None while the spindle is off');
  }
});

it('shows the material reference below the live surface speed', () => {
  const surface = one(readouts(true), byAttr('data-insight-row', 'surface'));
  expect(text(one(surface, byAttr('class', 'insight-sub')))).toBe('range 200–450 m/min');
});
