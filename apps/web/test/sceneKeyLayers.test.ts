import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { SceneKey } from '../src/preview/SceneKey.ts';

it('keeps the missing tool note before the marker and only links editable tools', () => {
  const tool = { number: 8, shape: null, name: null, note: 'Missing tool', missing: 8 };
  const props = { scene: null, markerPreview: true, tool };
  const locked = renderToString(h(SceneKey, props));
  expect(locked).toMatch(/Missing tool.*data-active-tool="T8".*data-scene="tool-preview"/);
  expect(locked).not.toContain('add-tool-number');
  const editable = renderToString(h(SceneKey, { ...props, onAddTool: () => undefined }));
  expect(editable).toContain('Add T8 to your tool table');
  expect(renderToString(h(SceneKey, { scene: null }))).not.toContain('tool-preview');
});
