import { expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { PreviewSvg } from '../src/preview/PreviewSvg.tsx';

it('does not traverse large segment arrays during render, even with a live marker', () => {
  const count = 100_001;
  const segments = {
    kinds: new Uint8Array(count).fill(2),
    lineToVertex: new Uint32Array([1, count]),
    get vertices(): Float32Array { throw new Error('synchronous path scan'); },
  };
  const html = renderToString(h(PreviewSvg, {
    segments, showRapids: true, highlight: 1, envelope: null, marker: { x: 0, y: 0, lag: 'fresh' },
  }));
  expect(html).toContain('aria-busy="true"');
});

it('keeps the grid, highlight and every marked move through decimation', async () => {
  const { draw } = await import('../src/gcode-worker/drawing.ts');
  const { svgPaths, svgGrid } = await import('@synthetos/gcode-view');
  const list = {
    kinds: new Uint8Array([0, 2, 2, 2]), lineToVertex: new Uint32Array([1, 2, 3, 4]),
    vertices: new Float32Array([0, 0, 0, 2, 1, 0, 3, 4, 0, 5, 7, 0]), lineMarks: new Uint8Array([0, 1, 0]),
  };
  const options = { showRapids: true, maxSegments: 1, highlightLine: 1 };
  const result = await draw({ type: 'topView', input: structuredClone({ list, options }) });
  expect(result).toEqual({ p: svgPaths(list, options), grid: svgGrid(list, options) });
  expect(result.p.outOfBounds).toBe('M2 -1L3 -4');
});
