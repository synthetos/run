import { linkHistory } from '../src/live/linkHistory.ts';
import { expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { stripStatus } from '../src/workspace/status.ts';
import { controlBlock } from '../src/workspace/controlBlock.ts';
import { createWorkspaceModel } from '../src/workspace/model.ts';
import { UnknownModal } from '../src/workspace/unknownModal.ts';
import { snap, view } from './runMotionHarness.ts';

const lostJob = { boardId: 'SIM-EN-0001', reported: 10, sent: 36, total: 83 };
const ctx = { observing: false, trustOffered: false };
it('reconnect with the same board keeps the block and offers a fresh check, not Resume', () => {
  const s = snap({ base: 'CONNECTED_UNKNOWN', overlays: ['ORPHANED_MOTION'], live: { ...snap().live, line: 33 } });
  const v = { ...view(s), lostJob };
  expect(stripStatus(v, null).title).toBe('Job connection lost');
  expect(stripStatus(v, null).readouts.find(r => r.label === 'Job')?.title).toContain('Last sent N36');
  expect(controlBlock(v, ctx)?.lines.join(' ')).toContain('Board now reports N33');
  expect(controlBlock(v, ctx)?.actions.map(a => a.id)).toEqual(['disconnect']);
  expect(stripStatus(view(s), null).title).toBe("Moves this page didn't send");
});
it('retains the historical lines in the position check when the board reports rest', () => {
  const s = snap({ base: 'CONNECTED_UNKNOWN', primaryOverlay: 'UNKNOWN', overlays: ['UNKNOWN'], live: { ...snap().live, line: 36 } });
  const model = createWorkspaceModel();
  model.live.value = { ...view(s), lostJob };
  const html = renderToString(h(UnknownModal, { model }));
  expect(html).toContain('Last reported N10');
  expect(html).toContain('Last sent N36 of 83');
  expect(html).toContain('Board now reports N36');
  expect(html).not.toContain('stopped at');
  expect(stripStatus(model.live.value, null).title).not.toBe('Job connection lost');
});

it('retires the receipt after the machine check so a later interruption cannot inherit it', () => {
  const restored = view(snap({ base: 'IDLE_UNHOMED', overlays: [] })).message;
  if (!restored) throw new Error('missing snapshot');
  expect(linkHistory(null, restored, lostJob)).toBeUndefined();
});
