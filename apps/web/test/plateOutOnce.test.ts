/**
 * After a probe the touch plate may still be on the machine. Position says so with its button; Jog and Spindle stay
 * off without saying it again (first walk 2: the same line showed under Position's card, Jog and Spindle).
 */
import { expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { createWorkspaceModel, type LiveActions } from '../src/workspace/model.ts';
import { probeControlReason } from '../src/workspace/operationState.ts';
import { JogSection, PositionPanel, SpindleSection } from '../src/workspace/views/RunView.tsx';
import { probeSnap } from './probeFixture.ts';
import { snap, view } from './runMotionHarness.ts';

const LINE = 'Take the touch plate and lead off first';

function column(probeZ: ReturnType<typeof probeSnap>): string {
  const model = createWorkspaceModel();
  model.live.value = view(snap({ probeZ }), true);
  model.actions.value = { motion: async () => null } as unknown as LiveActions;
  return renderToString(h('div', null, h(PositionPanel, { model }), h(JogSection, { model, onGoToZero: () => undefined }), h(SpindleSection, { model })));
}

it.each([
  ['the cancelled probe card', probeSnap({ step: 'result', outcome: { kind: 'cancelled' }, plateOut: true })],
  ['the probe row after the card', probeSnap({ step: 'closed', plateOut: true })],
])('with %s, the plate is named once, with its button, and not under Jog or Spindle', (_name, probe) => {
  const html = column(probe);
  expect(html).toContain('data-action="probe-plate-off"');
  expect(html).not.toContain(LINE);
  // Spindle start stays off while the plate is out; the reason still holds for the Run checks and the terminal.
  expect(probeControlReason(probe, 'spindle')).toContain(LINE);
  expect(probeControlReason(probe, 'jog')).toContain(LINE);
});

it('during the touch test, Jog and Spindle still say why they are off', () => {
  const html = column(probeSnap({ step: 'touch', plateOut: true }));
  expect(html).toContain('Jog is off during the touch test and the probe');
  expect(html).toContain('Probe Z is in progress.');
});
