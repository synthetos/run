import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { reportsNotes, reportsNotice } from '../src/workspace/reportsNotice.ts';
import { snap, view } from './runMotionHarness.ts';

it('orders report changes, detail, restored line mode and heartbeat in both presentations', () => {
  const reports = { phase: 'done', heartbeatMs: null, changes: [{ setting: 'sr' }, { setting: 'sv', from: 0, to: 1 }], detail: 'incomplete' };
  const rxm = { changed: { kind: 'restore', to: 1 } };
  const live = view(snap({ reports, rxm, job: null }));
  expect(reportsNotes(live).map(note => note.id)).toEqual([
    'reports-sr', 'reports-sv', 'reports-detail', 'reports-rxm', 'reports-heartbeat',
  ]);
  expect(renderToString(h('div', null, reportsNotice(live)))).toMatch(/W35.*W36.*incomplete.*W44.*no-heartbeat/);
  expect(reportsNotes(view(snap({ reports, rxm, job: {} }))).some(note => note.id === 'reports-rxm')).toBe(false);
  expect(reportsNotice(null)).toBeNull();
  expect(reportsNotes(null)).toEqual([]);
});
