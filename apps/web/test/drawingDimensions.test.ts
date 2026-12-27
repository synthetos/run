import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { ToolDrawing } from '../src/workspace/toolDrawing/ToolDrawing.ts';

it('exposes editable dimensions only when a picker is available', () => {
  const tool = { type: 'flat' as const, geometry: { diameter: 6, shank: 6, flutes: 2, fluteLength: 22, overallLength: 50, stickout: 30 } };
  const editable = renderToString(h(ToolDrawing, { tool, onPick: () => undefined }));
  const fixed = renderToString(h(ToolDrawing, { tool }));
  for (const key of ['diameter', 'shank', 'fluteLength', 'stickout']) {
    expect(editable).toContain('data-dim="' + key + '" tabindex="0" role="button"');
    expect(fixed).toContain('data-dim="' + key + '"');
  }
  expect(fixed).not.toContain('role="button"');
});
