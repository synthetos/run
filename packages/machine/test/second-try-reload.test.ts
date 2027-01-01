/** After a reload (SAFETY 4.6) the board may end the position check, but not after a second identification (4.4): its FAULT stays. */
import { expect, it } from 'vitest';
import { PHASE_2_RELEASE } from '@synthetos/safety';
import { EN_APPROVED, answers } from './motionHarness.ts';
import { Driver, SIM_INFO } from './sessionDriver.ts';
import { PORT } from './simTransport.ts';

/** Board EN-1 after a reload, at rest and not homed. `broken`: an unexpected response at `hv`. */
function reloaded(broken: boolean): Driver {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.intent({ intent: 'connect', port: PORT, expectedDeviceId: null, unknown: true, previousBoards: ['EN-1'] });
  d.feed({ type: 'transportAcquired', epoch: d.state.epoch });
  d.feed({ type: 'opened', epoch: d.state.epoch, info: SIM_INFO });
  if (broken) {
    d.answer(answers(), token => token === 'hv');
    d.written();
    d.line('{"r":{"n":7,"x":1},"f":[3,0,9]}');
    expect(d.state.fault?.cause).toBe('unexpectedResponse');
    d.fire('settle');
  }
  d.answer(answers());
  expect(d.state.identity?.id).toBe('EN-1');
  return d;
}

it('without a fault the board that is not homed ends the check', () => {
  expect(reloaded(false).state.overlays).toEqual([]);
});

it('after a second identification the check stays, also once the fault is acknowledged', () => {
  const d = reloaded(true);
  expect(d.state.overlays).toEqual(expect.arrayContaining(['FAULT', 'UNKNOWN']));
  expect(d.state.previousBoards).toBeUndefined();
  expect(d.intent({ intent: 'ackFault' }).allowed).toBe(true);
  d.answer(answers());
  d.fire('verify');
  d.answer(answers());
  expect(d.state.fault).toBeNull();
  expect(d.state.overlays).toEqual(['UNKNOWN']);
});
