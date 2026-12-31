import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import type { FlashView, PostFlashView } from '../src/machine-worker/flashTypes.ts';
import { UpdateDone } from '../src/workspace/views/firmware/UpdateDone.tsx';

const flash = { id: 76, board: { fb: 450.07 }, versionCheck: { ok: true, reported: 450.08, expected: 450.08 } } as FlashView;
const comparison = { compared: ['xvm'], excluded: ['id'] };
const post = { phase: 'clear', comparison, offsets: { read: true, changes: [] } } as unknown as PostFlashView;
const show = (state: PostFlashView | null, defaulted = false, view = flash) =>
  renderToString(h(UpdateDone, { flash: view, post: state, defaulted, hub: null, advanced: false }));

it('requires a reported version and no restore or switch lock before closing the dial', () => {
  expect(show(post)).toContain('fw-dial');
  expect(show(post)).toContain('was 450.07');
  expect(show(post, false, { ...flash, versionCheck: null })).toBe('');
  for (const phase of ['restoreRequired', 'awaitingRead', 'switchCheck'] as const) expect(show({ ...post, phase })).toBe('');
});
it('states only comparisons made after the restart', () => {
  expect(show(post)).toContain('Your settings and work offsets match the backup.');
  expect(show({ ...post, offsets: { read: false, changes: [] } })).toContain('Checked against your backup. No differences found.');
  expect(show(null)).not.toContain('backup');
  expect(show(post, true)).toContain('Some saved settings were reset to their defaults. They match your backup.');
});
it('groups changed axes by offset and gives navigation only', () => {
  const changes = ['X', 'Y'].map(axis => ({ axis, offset: 'G54', before: 125.4, now: 0 }));
  const result = show({ ...post, offsets: { read: true, changes } });
  expect(result).toContain('One work offset changed');
  expect(result.match(/G54/g)).toHaveLength(1);
  expect(result).toContain('X 125.400 → 0.000');
  expect(result).toContain('Y 125.400 → 0.000');
  expect(result).toContain('Open Offsets');
  expect(result).not.toContain('data-machine-control');
});
