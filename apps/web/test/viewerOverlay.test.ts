/**
 * Nothing is written over the 3D drawing (owner, 2026-12-31): a prompt takes the place of an empty picture, and every
 * explanation is in the Notes tab; Expand toggles.
 */
import { describe, expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { ViewerOverlay } from '../src/preview/ViewerOverlay.tsx';
import { lightNotes } from '../src/preview/Preview3D.tsx';
import { UNSET_NOTE } from '../src/preview/livePlacement.ts';
import { previewNotes, splitNote } from '../src/preview/previewNotes.ts';
import { publishNotes, resetNotes } from '../src/workspace/notes/notes.ts';
import { ExpandButton, previewExpanded } from '../src/preview/expandPreview.tsx';
import type { SceneKeyProps } from '../src/preview/SceneKey.ts';
import type { JobScene } from '../src/preview/sceneModel.ts';
import { byAttr, one, root } from './tree.ts';

const scene = { layers: { solids: [], rings: [] }, notes: ['Machine position not set.', 'Work zero Z is 46.6 mm above the planned zero.'], bedLabel: 'Bed', bedPlaceholder: true } as unknown as JobScene;
const key: SceneKeyProps = { scene, simple: true };
const unset: SceneKeyProps = { scene: { ...scene, notes: [UNSET_NOTE] }, simple: true };

describe('ViewerOverlay (owner, 2026-11-09: the viewer shows the picture)', () => {
  it('the light preview is a note with the same words, not text over the picture', () => {
    expect(lightNotes(null, false)).toEqual([]);
    expect(lightNotes({ light: 'software', scale: 0.5, costMs: null }, false)).toMatchObject([{ topic: 'Preview', title: 'Light preview: this computer has no 3D acceleration', body: '' }]);
    expect(lightNotes({ light: 'slow', scale: 0.5, costMs: 80 }, true)).toMatchObject([{ title: 'Light preview: 3D drawing is slow on this computer', body: 'Coarse detail.' }]);
  });
  it('a tool number the table lacks is a note that can add it', () => {
    const tool = { number: 8, shape: null, name: null, note: 'Missing tool', missing: 8 };
    expect(previewNotes({ ...key, tool }).at(-1)).toMatchObject({ body: 'Missing tool', link: { kind: 'action', action: 'add-tool-number', label: 'Add T8 to your tool table' } });
    expect(previewNotes({ ...key, tool: { ...tool, missing: null } }).at(-1)).toMatchObject({ link: { kind: 'view', view: 'tools' } });
  });
  it('the scene\'s notes become notes for the Notes tab: a title and a short body', () => {
    expect(previewNotes(key).map((n) => [n.topic, n.title, n.body])).toEqual([
      ['Preview', 'Machine position not set.', ''],
      // The Z note is folded into the Run step's work zero note (owner, 2026-11-09).
    ]);
    expect(previewNotes(null)).toEqual([]);
    expect(splitNote('Machine position not set: the job is shown as planned. Home first.')).toEqual({ title: 'Machine position not set.', body: 'The job is shown as planned. Home first.' });
  });

  it('no menu, chip, pill or note over the drawing', () => {
    resetNotes();
    publishNotes('preview', previewNotes(unset));
    const tool = { number: 8, shape: null, name: null, note: 'Missing tool', missing: 8 };
    const html = renderToString(h(ViewerOverlay, { sceneKey: { ...unset, tool }, prompt: h('div', { 'data-test': 'prompt' }, 'Open a file') }));
    expect(html).toContain('data-test="prompt"');
    for (const gone of ['viewer-menu', 'viewer-overlay-bar', 'position-chip', 'open-notes', 'Missing tool', UNSET_NOTE]) expect(html, gone).not.toContain(gone);
    resetNotes();
  });

  it('nothing to show is nothing', () => {
    expect(renderToString(h(ViewerOverlay, { sceneKey: null }))).toBe('');
  });
});

describe('ExpandButton', () => {
  it('toggles the expanded state and says what it will do', () => {
    previewExpanded.value = false;
    const off = root(h(ExpandButton, null));
    expect(off.props['aria-pressed']).toBe('false');
    (one(off, byAttr('data-action', 'preview-expand')).props['onClick'] as () => void)();
    expect(previewExpanded.value).toBe(true);
    const on = root(h(ExpandButton, null));
    expect(on.props['aria-pressed']).toBe('true');
    previewExpanded.value = false;
  });
});
