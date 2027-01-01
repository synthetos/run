import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { SceneKey } from '../src/preview/SceneKey.ts';

it('names the marker\'s tool and leaves the missing tool note to the Notes tab', () => {
  const tool = { number: 8, shape: null, name: null, note: 'Missing tool', missing: 8 };
  const html = renderToString(h(SceneKey, { scene: null, markerPreview: true, tool, onAddTool: () => undefined }));
  expect(html).toMatch(/data-active-tool="T8".*data-scene="tool-preview"/);
  expect(html).not.toMatch(/Missing tool|Add T8/);
  expect(renderToString(h(SceneKey, { scene: null }))).not.toContain('tool-preview');
});
