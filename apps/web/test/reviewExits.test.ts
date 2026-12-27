import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { ReviewExits } from '../src/workspace/reviewExits.ts';
import { createWorkspaceModel } from '../src/workspace/model.ts';
import { boardView } from './boardViews.ts';

it('offers review with Keep disabled until actions are available, and hides accepted drift', () => {
  const model = createWorkspaceModel();
  const view = boardView();
  const message = view.message!;
  const panel = () => renderToString(h(ReviewExits, { model, onReview: () => undefined }));
  for (const accepted of [false, true]) {
    model.live.value = {
      ...view,
      message: { ...message, snapshot: { ...message.snapshot, overlays: ['NEEDS_REVIEW'] } },
      readout: { ...view.readout, phase: {
        kind: 'drift', accepted, hash: 'a'.repeat(64),
        reference: { deviceHash: 'b'.repeat(64), settings: {}, at: '2026-10-01' },
        result: { drift: true, reasons: ['hash'], diffs: [] },
      } },
    };
    if (accepted) expect(panel()).toBe('');
    else expect(panel()).toMatch(/review-keep" disabled.*review-open/);
  }
});
