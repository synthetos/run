import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { ToolShapeFields } from '../src/workspace/views/ToolShapeFields.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';

it('keeps angle, optional tip and stickout controls in order in both editors', () => {
  const base = SEED_TOOLS[0]!.tool;
  const tool = { ...base, type: 'v-bit' as const, geometry: { ...base.geometry, vAngle: 60, tipWidth: 0 } };
  const props = { tool, set: () => undefined };
  const plain = renderToString(h(ToolShapeFields, props));
  const inches = renderToString(h(ToolShapeFields, { ...props, unit: 'in', onValidity: () => undefined }));
  for (const html of [plain, inches]) {
    expect(html).toMatch(/vAngle.*°.*tipWidth.*shank.*stickout/);
  }
  expect(plain).toContain('mm');
  expect(inches).toContain('>in<');
});
