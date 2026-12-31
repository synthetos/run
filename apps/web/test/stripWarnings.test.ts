import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { STOP_TEXT, w12 } from '@synthetos/safety';
import { StopControls } from '../src/live/stopControls.ts';
import { MachineStrip } from '../src/workspace/MachineStrip.ts';
import { stripStatus } from '../src/workspace/status.ts';
import { snap, view } from './jobFixtures.ts';

const fault = { cause: 'stopNotConfirmed', detail: 'Stop not confirmed: use your E-stop.' };

const mayBeOn = { kind: 'failed', text: "The spindle and coolant may still be on: use your E-stop or the controller's own stop.", at: 1 };

it.each([
  ['a stop still going, its M5 or M9 failed', { base: 'STOPPING_JOB', notices: { adviseEstop: true, motion: mayBeOn },
    motion: { op: 'stop', phase: 'finish', hold: false, held: false, stopping: true, outputsUnconfirmed: true } }],
  ['a stop that ended with M5 or M9 failed', { notices: { adviseEstop: true, motion: { ...mayBeOn, outputsPending: true } } }],
  ['such a stop on a board that went silent', { overlays: ['STALE'], notices: { adviseEstop: true, motion: { ...mayBeOn, outputsPending: true } } }],
  ['such a stop with the position unknown', { overlays: ['UNKNOWN'], notices: { adviseEstop: true, motion: { ...mayBeOn, outputsPending: true } } }],
  ['failed stop', { overlays: ['FAULT'], fault }],
  ['W12', { overlays: ['FAULT'], fault: { ...fault, detail: w12() } }],
  ['lost link', { overlays: ['LOST'] }],
  ['unowned motion', { overlays: ['ORPHANED_MOTION'] }],
  ['unconfirmed pause', { notices: { motion: { kind: 'failed', text: STOP_TEXT.pauseNoAnswer } } }],
] as const)('keeps %s advice and readouts in place through every Pause band', (_, extra) => {
  const status = stripStatus(view(snap(extra)), null);
  expect(status.text).toMatch(/E-stop/i);
  const draw = (band: 'held' | 'pausing' | 'pause-no-answer' | 'paused-idle' | null) =>
    renderToString(h(MachineStrip, { status, previousSession: false,
      stop: { band, prominent: true, available: true, outcome: {
        kind: 'not-delivered', action: 'pause', machines: [{ machine: 'synthetos-machine:B', delivered: false }],
      } },
    }));
  const before = draw(null);
  expect(before).toContain(STOP_TEXT.notDelivered);
  for (const band of ['pausing', 'pause-no-answer', 'paused-idle', 'held'] as const) expect(draw(band)).toBe(before);
});

it('a jog that ended later does not go before the Pause band, although an earlier stop advised the E-stop', () => {
  const motion = { kind: 'failed', text: 'Jog stopped: the button was let go, or the page lost touch with it.', at: 2 };
  expect(stripStatus(view(snap({ notices: { adviseEstop: true, motion } })), null)).toMatchObject({ text: motion.text });
  expect(stripStatus(view(snap({ notices: { adviseEstop: true, motion } })), null).stopPriority).not.toBe(true);
});

it('a second Pause still reaches the worker while the stop fault remains visible', () => {
  let presses = 0;
  const controls = new StopControls({
    broadcast: async action => ({ kind: 'no-machine', action, machines: [] }),
    pauseOwnWorker: () => { presses++; },
    timers: { setTimeout: () => 0, clearTimeout: () => {} },
  });
  const s = snap({ overlays: ['FAULT'], fault });
  controls.setLive(true);
  controls.setSnapshot(s);
  for (let i = 0; i < 2; i++) {
    controls.pause();
    expect(renderToString(h(MachineStrip, {
      status: stripStatus(view(s), null), stop: controls.view.value, previousSession: false,
    }))).toContain(fault.detail);
  }
  expect(presses).toBe(2);
});

it.each([
  ['unexpected reply', { overlays: ['FAULT'], fault: { cause: 'unexpectedResponse' } }],
  ['fault without detail', { overlays: ['FAULT'] }],
  ['controller alarm', { live: { machineClass: 'alarm', hold: 6 } }],
  ['blocked', { base: 'BLOCKED' }],
] as const)('retains the held spindle warning for %s', (_, extra) => {
  const status = stripStatus(view(snap({ live: { hold: 6 }, ...extra })), null);
  expect(status.tone).toBe('alarm');
  const html = renderToString(h(MachineStrip, { status, previousSession: false,
    stop: { band: 'held', prominent: true, available: true, outcome: null },
  }));
  expect(html).toContain('data-safety="W30"');
  expect(html).toContain('data-safety="W10"');
  expect(html).toContain(STOP_TEXT.paused);
  expect(html).not.toContain('data-machine-control="resume"');
});
