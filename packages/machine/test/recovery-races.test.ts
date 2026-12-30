import { PHASE_2_RELEASE } from '@synthetos/safety';
import { expect, it } from 'vitest';
import { EN_APPROVED } from './jobHarness.ts';
import { Driver, EN_ANSWERS, EN_READY_BANNER } from './sessionDriver.ts';

const OK = '{"r":{},"f":[3,0,10]}';
const num = (token: string, v: number): string => JSON.stringify({ r: { [token]: v }, f: [3, 0, 10] });
const BASE = { ...EN_ANSWERS, gc: OK };
const X_SWITCH = '{"r":{"x":{"am":1,"sn":0,"sx":1,"sv":500,"tn":0,"tm":100,"lb":2}},"f":[3,0,10]}';

function idle(): Driver {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.open();
  d.answer(BASE);
  d.intent({ intent: 'read', tokens: ['x'] });
  d.answer({ ...BASE, x: X_SWITCH });
  return d;
}

it('a Stop during the final home read keeps precedence over its failed readback', () => {
  const d = idle();
  d.intent({ intent: 'home', axes: ['x'] });
  d.written();
  d.line(OK);
  d.line('{"sr":{"stat":9}}');
  d.answer(BASE, token => token === 'home');
  expect(d.writing).toBe('home');
  d.written();
  expect(d.intent({ intent: 'stopJob' }).allowed).toBe(true);
  expect(d.realtime()).toContain(33);
  d.line(num('home', 0));
  expect(d.state.base).toBe('STOPPING_JOB');
  expect(d.state.live.interruptedHome).toEqual(['x']);
  expect(d.state.motion?.reason).toBe('stopJob');
  const polls = d.answer(BASE);
  expect(polls.filter(token => token === 'qr')).toHaveLength(2);
  expect(d.state.motion).toBeNull();
  expect(d.state.base).toBe('CONNECTED_UNKNOWN');
  expect(d.state.live.interruptedHome).toEqual(['x']);
});

it('refuses to home a different axis while Z still needs to be recovered', () => {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.open(null, new Map([['EN-1', ['z']]]));
  d.answer({ ...BASE, id: '{"r":{"id":"EN-1"},"f":[3,0,10]}' });
  d.intent({ intent: 'read', tokens: ['x'] });
  d.answer({ ...BASE, x: X_SWITCH });
  const from = d.effects.length;
  expect(d.intent({ intent: 'home', axes: ['x'] })).toMatchObject({ allowed: false, reason: 'Position not verified.' });
  expect(d.effects.slice(from).some(e => e.kind === 'writeLine')).toBe(false);
  expect(d.state.live.interruptedHome).toEqual(['z']);
});

it('a missing id preserves the anonymous quarantine and grants no motion', () => {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.open(null, new Map([['', ['z']]]));
  d.answer({ ...BASE, id: '{"r":{},"f":[3,100,10]}' });
  expect(d.state.live.interruptedHome).toEqual(['z']);
  expect(d.state.overlays).toContain('READ_ONLY');
  expect(d.intent({ intent: 'setMachinePosition', axes: ['z'] }).allowed).toBe(false);
});

it('an empty id can resolve its interrupted search without retiring another board’s record', () => {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.open(null, new Map([['', ['z']], ['other', ['y']]]));
  d.answer({ ...BASE, id: '{"r":{"id":""},"f":[3,0,10]}' });
  expect(d.state.live.interruptedHome).toEqual(['z']);
  expect(d.intent({ intent: 'setMachinePosition', axes: ['z'] })).toEqual({ allowed: true });
  d.answer({ ...BASE, home: num('home', 0), hom: '{"r":{"hom":{"x":0,"y":0,"z":1}},"f":[3,0,10]}' });
  expect(d.state.live.interruptedHome).toBeUndefined();
  expect(d.state.interruptedHomes).toEqual(new Map([['other', ['y']]]));
});

it('a deferred failure preserves the outstanding stat reply and replaces the remaining poll with a single refresh', () => {
  const d = idle();
  d.intent({ intent: 'home', axes: ['x'] });
  d.written();
  d.line(OK);
  expect(d.writing).toBe('stat');
  d.written();
  d.line('{"r":{},"msg":"Homing error - X axis","f":[3,240,11]}');
  expect(d.state.live.interruptedHome).toEqual(['x']);
  d.line(num('stat', 3));
  expect(d.answer(BASE)).toEqual(['hom', 'home', 'stat', 'hold', 'vel', 'qr']);
  expect(d.state.fault).toBeNull();
  expect(d.state.base).toBe('CONNECTED_UNKNOWN');
});

it.each(['{"unknown":1}', '{"r":null,"f":[3,240,11]}', '{"msg":"other","r":{},"f":[3,240,11]}'])(
  'does not mistake damaged input %s for a deferred search failure', frame => {
    const d = idle();
    d.intent({ intent: 'home', axes: ['x'] });
    d.written();
    d.line(OK);
    d.answer({ ...BASE, stat: num('stat', 9), vel: num('vel', 5), qr: num('qr', 31) });
    d.line(frame);
    expect(d.state.base).toBe('HOMING');
    expect(d.state.live.interruptedHome).toBeUndefined();
  },
);

it('does not name a limit input from an out-of-range number', () => {
  const d = idle();
  d.line('{"er":{"fb":450.01,"st":203,"msg":"Limit hit - input 9"}}');
  expect(d.state.fault).toMatchObject({ cause: 'exceptionReport', detail: expect.stringContaining('input 9') });
  expect(d.state.notices.limitHit).toBeUndefined();
});

it('a Stop arriving while the last verification read is in flight takes precedence over fault acknowledgement', () => {
  const d = idle();
  d.line(EN_READY_BANNER);
  expect(d.intent({ intent: 'ackFault' }).allowed).toBe(true);
  d.answer(BASE);
  d.at += 250;
  d.fire('verify');
  d.answer(BASE, t => t === 'qr');
  expect(d.writing).toBe('qr');
  d.written();
  expect(d.intent({ intent: 'stopJob' }).allowed).toBe(true);
  d.line(num('qr', 32));
  expect(d.state.overlays).toContain('FAULT');
  expect(d.state.notices.ackFaultRefused).toBe('Another move is still running.');
  expect(d.state.motion?.reason).toBe('stopJob');
});
