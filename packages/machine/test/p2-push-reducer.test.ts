/**
 * The push-driven connect sequence, homing and offsets on the pure reducer with scripted answers (amendment
 * 2026-11-02; T-S101–T-S106): the branches the firmware model does not reach on its own (refused and
 * mismatched report steps, damaged and missing answers, an alarm at connect, homing that ends unseen, a
 * refused G28.2 or G92, the heartbeat silence window).
 */
import { type ApprovedBuilds } from '@synthetos/protocol';
import { PHASE_2_RELEASE } from '@synthetos/safety';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TIMINGS, HEARTBEAT_INTERVAL_MS, HEARTBEAT_S, RUN_SR_FIELDS, checkWrite, droView, phase1WriteVerdict, reportSteps, snapshotOf, srListLine, srListMatches, type SessionEffect, type SessionIntent } from '../src/index.ts';
import { Driver, EN_ANSWERS, EN_READY_BANNER, TG_ANSWERS } from './sessionDriver.ts';

const EN_APPROVED: ApprovedBuilds = {
  environment: 'staging',
  builds: [{ channel: 'bench', dialect: 'tinyg-en', fb: 450.01, fbs: null, commit: 'e'.repeat(40), note: 'test' }],
};

const OK = '{"r":{},"f":[3,0,10]}';
const num = (token: string, v: number): string => `{"r":{"${token}":${v}},"f":[3,0,10]}`;
const RUN_SR = `{"r":{"sr":{${RUN_SR_FIELDS.map((f) => `"${f}":0`).join(',')}}},"f":[3,0,10]}`;
const BASE: Record<string, string> = { ...EN_ANSWERS, gc: OK, clear: '{"r":{"clear":null},"f":[3,0,10]}' };

/** Connects in a motion session and answers everything up to the first report step (left unwritten). */
function toReports(patch: Record<string, string> = {}, options: { readonly unknown?: boolean } = {}): Driver {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  if (options.unknown === true) d.state = { ...d.state, unknownOnNextConnect: true };
  d.open();
  d.answer({ ...BASE, ...patch }, () => d.state.reports.phase === 'configuring');
  return d;
}

/** Writes the line being written and answers it with `reply`. */
function step(d: Driver, reply: string): string {
  const line = d.state.writing?.token as string;
  d.written();
  d.line(reply);
  return line;
}

const logs = (d: Driver): string[] => d.effects.filter((e): e is Extract<SessionEffect, { kind: 'log' }> => e.kind === 'log').map((e) => e.text);
const req = (d: Driver, r: SessionIntent) => d.intent(r);

describe('T-S101: report configuration branches', () => {
  it('pure steps: only what differs, then the heartbeat; the list shape fits a JSON line', () => {
    expect(reportSteps({ srList: RUN_SR_FIELDS, sv: 1, si: 250 }).map((s) => s.kind)).toEqual(['rtProbe', 'heartbeat']);
    expect(reportSteps({ srList: undefined, sv: undefined, si: undefined }).map((s) => s.kind)).toEqual(['srList', 'srReadback', 'rtProbe', 'heartbeat']);
    expect(reportSteps({ srList: [...RUN_SR_FIELDS].reverse(), sv: 2, si: 1001 }).map((s) => s.kind)).toEqual(['sv', 'svReadback', 'si', 'siReadback', 'rtProbe', 'heartbeat']);
    expect(srListMatches(undefined)).toBe(false);
    expect(srListMatches([...RUN_SR_FIELDS, 'admo'])).toBe(false);
    // OD-34: the active tool is in run's list, so a board with the previous list (no `tool`) is written once more.
    expect(RUN_SR_FIELDS).toContain('tool');
    expect(srListLine()).toContain('tool:true');
    expect(srListMatches(RUN_SR_FIELDS.filter((f) => f !== 'tool'))).toBe(false);
    expect(RUN_SR_FIELDS.length).toBeLessThanOrEqual(30); // NV_STATUS_REPORT_LEN
    expect(srListLine().length).toBeLessThan(254);
    expect(srListLine()).not.toContain('ram');
  });

  it('a refused list write skips its read-back and is recorded; a refused heartbeat too; the configuration still ends', () => {
    const d = toReports({ rt: '{"r":{"rt":{"hb":0,"qt":"","up":5}},"f":[3,0,10]}' });
    expect(d.state.reports.step?.kind).toBe('srList');
    step(d, '{"r":{},"f":[3,100,10]}');
    expect(d.state.reports.step?.kind).toBe('rtProbe');
    step(d, '{"r":{"rt":{"hb":0,"qt":"","up":5}},"f":[3,0,10]}');
    expect(d.state.reports.step?.kind).toBe('heartbeat');
    step(d, '{"r":{},"f":[3,110,10]}');
    expect(d.state.reports).toMatchObject({ phase: 'done', heartbeatMs: null, changes: [] });
    expect(d.state.reports.detail).toBe(`the board refused ${srListLine()} (status 100); the board refused the heartbeat (status 110)`);
    expect(logs(d).at(-1)).toContain('reports: configured (heartbeat not available)');
  });

  it('a heartbeat refused with a range error (110) leaves the no-heartbeat liveness path: one ENQ after the idle window, then STALE', () => {
    const d = toReports({ sr: RUN_SR, rt: '{"r":{"rt":{"hb":0,"qt":"","up":5}},"f":[3,0,10]}' });
    step(d, '{"r":{"rt":{"hb":0,"qt":"","up":5}},"f":[3,0,10]}');
    expect(d.state.reports.step?.line).toBe(`{"rt":{"hb":${HEARTBEAT_S}}}`);
    expect(d.state.reports.step?.line).toBe('{"rt":{"hb":1}}');
    step(d, '{"r":{},"f":[3,110,10]}');
    expect(d.state.reports).toMatchObject({ phase: 'done', heartbeatMs: null, detail: 'the board refused the heartbeat (status 110)' });
    expect(d.state.link).toEqual({ heartbeatMs: null, silenceMs: DEFAULT_TIMINGS.livenessIdleMs + DEFAULT_TIMINGS.staleAfterMs });
    expect(snapshotOf(d.state).reports.heartbeatMs).toBeNull();
    // The heartbeat-on path would go STALE after reportSilenceMs without asking; this one asks once first.
    d.at += DEFAULT_TIMINGS.livenessIdleMs;
    const before = d.effects.length;
    d.fire('watchdog');
    expect(d.state.overlays).not.toContain('STALE');
    expect(d.effects.slice(before)).toContainEqual(expect.objectContaining({ kind: 'writeRealtime' }));
    expect(d.state.liveness).not.toBeNull();
    d.at += DEFAULT_TIMINGS.staleAfterMs;
    d.fire('watchdog');
    expect(d.state.overlays).toContain('STALE');
  });

  it('sv and si are set and read back; a read-back that differs is said', () => {
    const d = toReports({ sv: num('sv', 0), si: num('si', 2000), sr: RUN_SR });
    expect(d.state.reports.step?.line).toBe('{sv:1}');
    step(d, num('sv', 1));
    step(d, num('sv', 0));
    expect(d.state.reports.step?.line).toBe('{si:250}');
    step(d, num('si', 250));
    step(d, '{"r":{},"f":[3,100,10]}');
    step(d, '{"r":{"rt":{"hb":0,"qt":"","up":5}},"f":[3,0,10]}');
    step(d, `{"r":{"rt":{"hb":${HEARTBEAT_S}}},"f":[3,0,10]}`);
    expect(d.state.reports.changes).toEqual([
      { setting: 'sv', from: 0, to: 1 },
      { setting: 'si', from: 2000, to: 250 },
    ]);
    expect(d.state.reports.detail).toBe('sv reads back 0, not 1; si reads back null, not 250');
    expect(d.state.reports.heartbeatMs).toBe(HEARTBEAT_INTERVAL_MS);
    expect(logs(d)).toContain('reports: Run changed sv from 0 to 1 (saved on the board)');
  });

  it('an sv or si that could not be read is left alone', () => {
    const d = toReports({ sr: RUN_SR, sv: '{"r":{},"f":[3,100,10]}', si: '{"r":{"si":"x"},"f":[3,0,10]}' });
    expect(d.state.reports.step?.kind).toBe('rtProbe');
  });

  it('a damaged answer to the watchdog\'s stat GET (no ENQ on this board) is ignored: the next ask follows', () => {
    const d = new Driver();
    d.open();
    d.answer(TG_ANSWERS);
    d.at += DEFAULT_TIMINGS.livenessIdleMs;
    d.fire('watchdog');
    expect(d.state.writing?.token).toBe('stat');
    d.written();
    d.line('{"r":{"stat":');
    expect(d.state.overlays).not.toContain('STALE');
  });

  it('a list read-back that is not run\'s list (or fails) is said', () => {
    const d = toReports();
    step(d, RUN_SR);
    step(d, '{"r":{},"f":[3,100,10]}');
    expect(d.state.reports.detail).toBe('the status report list read back is not the one run set');
    expect(d.state.reports.changes).toEqual([{ setting: 'sr' }]);
  });

  it('a damaged answer, or none, fails the configuration (and an unanswered one is STALE)', () => {
    const garbled = toReports();
    garbled.written();
    garbled.line('{"r":{"sr":');
    expect(garbled.state.reports).toMatchObject({ phase: 'failed', detail: `the answer to ${srListLine()} arrived damaged` });
    const readback = toReports();
    step(readback, RUN_SR);
    readback.written();
    readback.line('{"r":{"sr":');
    expect(readback.state.reports.detail).toBe('the answer to {"sr":null} arrived damaged');
    const silent = toReports();
    silent.written();
    silent.fire('answer');
    expect(silent.state.reports).toMatchObject({ phase: 'failed', detail: 'the board did not answer the sr read in time' });
    expect(silent.state.overlays).toContain('STALE');
    expect(logs(silent).at(-1)).toContain('reports: not configured');
  });

  it('a FAULT while configuring fails it; a second failure changes nothing', () => {
    const d = toReports();
    d.line('{"er":{"fb":450.01,"st":20,"msg":"x"}}');
    expect(d.state.overlays).toContain('FAULT');
    expect(d.state.reports.phase).toBe('failed');
    d.line('{"er":{"fb":450.01,"st":21,"msg":"y"}}');
    expect(d.state.reports.detail).toBe('a fault latched');
  });

  it('the connect-time read: a damaged answer leaves that value unknown, a missing one fails the read', () => {
    const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
    d.open();
    d.answer(BASE, (t) => t === 'tool' && d.state.reports.phase === 'seeding');
    d.written();
    d.line('{"r":{"tool":');
    expect(d.state.values['tool']).toMatchObject({ value: null, status: -1 });
    d.answer(BASE, (t) => t === 'sps');
    d.written();
    d.fire('answer');
    expect(d.state.reports).toMatchObject({ phase: 'failed', detail: 'the board did not answer the sps read in time' });
  });

  it('a board in alarm at connect is configured only once the alarm is cleared', () => {
    const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
    d.open();
    d.answer({ ...BASE, stat: num('stat', 2) }, () => d.state.reports.phase === 'pending');
    d.answer({ ...BASE, stat: num('stat', 2) });
    expect(d.state.base).toBe('ALARM');
    expect(d.state.reports.phase).toBe('pending');
    expect(req(d, { intent: 'clearAlarm' })).toEqual({ allowed: true });
    d.answer({ ...BASE, stat: num('stat', 1) }, () => d.state.reports.phase === 'configuring');
    expect(d.state.base).toBe('IDLE_UNHOMED');
    expect(d.state.reports.step?.kind).toBe('srList');
  });

  it('with the heartbeat on, silence for the window is STALE and nothing is sent; any line clears it', () => {
    const d = toReports({ sr: RUN_SR, rt: '{"r":{"rt":{"hb":0,"qt":"","up":5}},"f":[3,0,10]}' });
    step(d, '{"r":{"rt":{"hb":0,"qt":"","up":5}},"f":[3,0,10]}');
    step(d, `{"r":{"rt":{"hb":${HEARTBEAT_S}}},"f":[3,0,10]}`);
    expect(d.state.link).toEqual({ heartbeatMs: HEARTBEAT_INTERVAL_MS, silenceMs: DEFAULT_TIMINGS.reportSilenceMs });
    expect(d.last).toContainEqual(expect.objectContaining({ kind: 'armTimer', id: 'watchdog', ms: DEFAULT_TIMINGS.reportSilenceMs }));
    const before = d.effects.length;
    d.at += DEFAULT_TIMINGS.reportSilenceMs;
    d.fire('watchdog');
    expect(d.state.overlays).toContain('STALE');
    expect(d.effects.slice(before).some((e) => e.kind === 'writeLine' || e.kind === 'writeRealtime')).toBe(false);
    d.line('{"hb":{"stat":1,"hold":0,"up":9000,"qt":""}}');
    expect(d.state.overlays).not.toContain('STALE');
    expect(d.state.live.stat).toBe(1);
  });
});

/** A connected, configured motion session with homing settings read. */
function idle(patch: Record<string, string> = {}, options: { readonly unknown?: boolean } = {}): Driver {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  if (options.unknown === true) d.state = { ...d.state, unknownOnNextConnect: true };
  d.open();
  d.answer({ ...BASE, ...patch });
  req(d, { intent: 'read', tokens: ['x'] });
  d.answer({ ...BASE, x: '{"r":{"x":{"am":1,"sn":0,"sx":1,"sv":500,"tn":0,"tm":100,"lb":2}},"f":[3,0,10]}', ...patch });
  return d;
}

it('a Stop during the final home read keeps precedence over its failed readback', () => {
  const d = idle();
  req(d, { intent: 'home', axes: ['x'] });
  step(d, OK);
  d.line('{"sr":{"stat":9}}');
  d.answer(BASE, token => token === 'home');
  expect(d.writing).toBe('home');
  d.written();
  expect(req(d, { intent: 'stopJob' }).allowed).toBe(true);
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
  req(d, { intent: 'read', tokens: ['x'] });
  d.answer({ ...BASE, x: '{"r":{"x":{"am":1,"sn":0,"sx":1,"sv":500,"tn":0,"tm":100,"lb":2}},"f":[3,0,10]}' });
  const from = d.effects.length;
  expect(req(d, { intent: 'home', axes: ['x'] })).toMatchObject({ allowed: false, reason: 'Position not verified.' });
  expect(d.effects.slice(from).some(e => e.kind === 'writeLine')).toBe(false);
  expect(d.state.live.interruptedHome).toEqual(['z']);
});

it('a missing id preserves the anonymous quarantine and grants no motion', () => {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.open(null, new Map([['', ['z']]]));
  d.answer({ ...BASE, id: '{"r":{},"f":[3,100,10]}' });
  expect(d.state.live.interruptedHome).toEqual(['z']);
  expect(d.state.overlays).toContain('READ_ONLY');
  expect(req(d, { intent: 'setMachinePosition', axes: ['z'] }).allowed).toBe(false);
});

it('an empty id can resolve its interrupted search without retiring another board’s record', () => {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.open(null, new Map([['', ['z']], ['other', ['y']]]));
  d.answer({ ...BASE, id: '{"r":{"id":""},"f":[3,0,10]}' });
  expect(d.state.live.interruptedHome).toEqual(['z']);
  expect(req(d, { intent: 'setMachinePosition', axes: ['z'] })).toEqual({ allowed: true });
  d.answer({ ...BASE, home: num('home', 0), hom: '{"r":{"hom":{"x":0,"y":0,"z":1}},"f":[3,0,10]}' });
  expect(d.state.live.interruptedHome).toBeUndefined();
  expect(d.state.interruptedHomes).toEqual(new Map([['other', ['y']]]));
});

it('a deferred failure preserves the outstanding stat reply and replaces the remaining poll with a single refresh', () => {
  const d = idle();
  req(d, { intent: 'home', axes: ['x'] });
  step(d, OK);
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
    req(d, { intent: 'home', axes: ['x'] });
    step(d, OK);
    d.answer({ ...BASE, stat: num('stat', 9), vel: num('vel', 5), qr: num('qr', 31) });
    d.line(frame);
    expect(d.state.base).toBe('HOMING');
    expect(d.state.live.interruptedHome).toBeUndefined();
  },
);

describe('T-S104: homing branches', () => {
  it('ends after three resting polls when the cycle was never seen running', () => {
    const d = idle();
    expect(req(d, { intent: 'home', axes: ['x'] })).toEqual({ allowed: true });
    d.answer({ ...BASE, gc: OK, stat: num('stat', 1), vel: num('vel', 0) }, (t) => t === 'qr');
    step(d, num('qr', 32));
    expect(d.state.motion?.phase).toBe('homing');
    d.fire('motion');
    d.answer({ ...BASE }, (t) => t === 'qr');
    step(d, num('qr', 32));
    expect(d.state.motion?.phase).toBe('homing');
    d.answer({ ...BASE }, (t) => t === 'qr');
    step(d, num('qr', 32));
    expect(d.state.motion?.phase).toBe('readback');
    d.answer({ ...BASE, home: num('home', 0) });
    expect(d.state.motion).toBeNull();
    expect(d.state.notices.change?.text).toBe('Homing failed. Check the home switches and their wiring.');
    expect(d.state.live.interruptedHome).toEqual(['x']);
    expect(d.state.base).toBe('CONNECTED_UNKNOWN');
  });

  it('a pushed report: homing (stat 9) is seen; a resting stat asks for a confirming poll; an alarm during the read-back keeps ALARM', () => {
    const d = idle();
    req(d, { intent: 'home', axes: ['x'] });
    step(d, OK);
    d.answer({ ...BASE, stat: num('stat', 9), vel: num('vel', 5), qr: num('qr', 31) });
    d.line('{"sr":{"stat":9}}');
    expect(d.state.motion?.seen).toBe(true);
    d.line('{"sr":{"posx":1}}');
    d.line('{"sr":{"stat":3}}');
    expect(d.state.writing?.token).toBe('stat');
    d.answer({ ...BASE, stat: num('stat', 3), hold: num('hold', 0) }, (t) => t === 'qr');
    step(d, num('qr', 32));
    d.answer({ ...BASE, stat: num('stat', 3), hold: num('hold', 0) }, (t) => t === 'qr');
    step(d, num('qr', 32));
    expect(d.state.motion?.phase).toBe('readback');
    d.answer({ ...BASE }, (t) => t === 'home');
    d.line('{"sr":{"stat":2}}');
    expect(d.state.base).toBe('ALARM');
    step(d, num('home', 1));
    expect(d.state.base).toBe('ALARM');
  });

  it.each([240, 241, 242, 243, 244, 245, 246, 247, 101])('an asynchronous %i with no named axis overrules an old homed flag', status => {
    const d = idle();
    req(d, { intent: 'home', axes: ['x'] });
    step(d, OK);
    d.answer({ ...BASE, stat: num('stat', 9), vel: num('vel', 5), qr: num('qr', 31) });
    d.line('{"sr":{"stat":9}}');
    d.line(JSON.stringify({ r: {}, msg: 'Homing error', f: [3, status, 11] }));
    d.line('{"sr":{"stat":3}}');
    d.answer({ ...BASE, stat: num('stat', 3), hold: num('hold', 0), home: num('home', 1) });
    expect(d.state.base).toBe('CONNECTED_UNKNOWN');
    expect(d.state.notices.motion?.text).toBe('Homing failed. Check the home switches and their wiring.');
  });

  it('a G28.2 the board refuses ends the homing without a hold, and reads the homing state back', () => {
    const d = idle();
    req(d, { intent: 'home', axes: ['x'] });
    const from = d.effects.length;
    step(d, '{"r":{},"f":[3,246,10]}');
    expect(d.state.motion).toBeNull();
    expect(d.state.base).toBe('IDLE_UNHOMED');
    expect(d.state.notices.change).toMatchObject({ kind: 'refused' });
    expect(d.effects.slice(from).some((e) => e.kind === 'writeRealtime')).toBe(false);
    expect([d.state.writing?.token, ...d.state.queue.map((q) => q.token)]).toEqual(['hom', 'home']);
  });
});

describe('T-S106: offset branches', () => {
  it('Set work zero needs a known G54..G59; a refused G92 says so; a refused M3 too', () => {
    const g53 = idle({ coor: num('coor', 0) });
    expect(req(g53, { intent: 'setWorkZero', axes: ['x'] })).toMatchObject({ allowed: false, remedy: 'Select G54 to G59 first.' });
    const unknown = idle({ coor: '{"r":{},"f":[3,100,10]}' });
    expect(req(unknown, { intent: 'setWorkZero', axes: ['x'] }).allowed).toBe(false);
    const d = idle();
    req(d, { intent: 'tempOffset', axes: ['x'] });
    step(d, '{"r":{},"f":[3,100,10]}');
    expect(d.state.notices.change).toMatchObject({ kind: 'refused', text: 'The controller refused G92 X0 (status 100).' });
    expect(d.state.motion).toBeNull();
    expect(d.writing).toBe('mpo');
    d.answer(BASE);
    req(d, { intent: 'spindleOn', output: 'spindle', direction: 'cw', rpm: 1000 });
    step(d, '{"r":{},"f":[3,100,10]}');
    expect(d.state.notices.motion).toMatchObject({ kind: 'refused' });
  });

  it('the DRO shows a dash for an axis the reports never carried', () => {
    const d = idle();
    const s = snapshotOf(d.state);
    const v = droView({ ...s, live: { ...s.live, pos: {} } }, 0);
    expect(v.axes[0]?.work).toBeNull();
  });
});

describe('the write gate: report configuration lines (H64)', () => {
  const enc = (t: string) => new TextEncoder().encode(`${t}\n`);
  const ctx = { readable: () => false, enqAllowed: false };

  it('admits a configuration shape only as the step in progress, and only with a reports release', () => {
    expect(phase1WriteVerdict(enc('{sv:1}'), ctx)).toMatchObject({ ok: false, reason: 'report configuration is not allowed in this release' });
    expect(phase1WriteVerdict(enc('{sv:1}'), { ...ctx, reportWritable: () => false })).toMatchObject({ ok: false });
    expect(phase1WriteVerdict(enc('{sv:1}'), { ...ctx, reportWritable: () => true })).toEqual({ ok: true, kind: 'report' });
    expect(phase1WriteVerdict(enc('{sr:{stat:true,mpox:true}}'), { ...ctx, reportWritable: () => true })).toEqual({ ok: true, kind: 'report' });
    // The heartbeat is whole seconds, 1..60 (edge-next RT_HB_MAX); run asks for 1.
    for (const good of ['{"rt":{"hb":1}}', '{"rt":{"hb":60}}']) expect(phase1WriteVerdict(enc(good), { ...ctx, reportWritable: () => true }), good).toEqual({ ok: true, kind: 'report' });
    for (const bad of ['{sr:{stat:true,md:true}}', '{ram:1,sr:{stat:true}}', '{sv:2}', '{si:5}', '{"rt":{"unsaved":null}}', '{"rt":{"hb":1000}}', '{"rt":{"hb":0}}', '{"rt":{"hb":61}}', '{"rt":{"hb":1.5}}', '{sr:{}}']) {
      expect(phase1WriteVerdict(enc(bad), { ...ctx, reportWritable: () => true }).ok, bad).toBe(false);
    }
    const d = toReports();
    expect(checkWrite(d.state, d.state, PHASE_2_RELEASE, enc(srListLine()), 'configureReports')).toBeUndefined();
    expect(checkWrite(d.state, d.state, PHASE_2_RELEASE, enc('{sv:1}'), 'configureReports')).toMatchObject({ kind: 'refused' });
    expect(checkWrite(d.state, d.state, { ...PHASE_2_RELEASE, reports: false }, enc(srListLine()), 'configureReports')).toMatchObject({ kind: 'denied' });
  });
});

it('reports an unattributed soft limit without claiming a typed move or a switch hit', () => {
  const d = idle();
  d.line('{"er":{"fb":450.01,"st":220,"msg":"Soft limit - G0 X150.7692"}}');
  expect(d.state.fault?.detail).toBe('The board reported a soft limit.');
  expect(d.state.notices.limitHit).toBe(d.state.fault?.detail);
  expect(d.state.notices.typed).toBeUndefined();
  d.line(EN_READY_BANNER);
  expect(d.state.notices.limitHit).toBeUndefined();
});

it('keeps the limit cause through verification and machine check until explicit Clear', () => {
  const d = idle();
  d.line('{"er":{"fb":450.01,"st":203,"msg":"Limit hit [$clear to reset] - input 2"}}');
  d.line('{"sr":{"stat":2}}');
  expect(d.state.fault?.detail).toBe('X max limit hit (input 2).');
  expect(req(d, {intent:'ackFault'}).allowed).toBe(true);
  d.answer(BASE);
  d.fire('verify');
  d.answer({ ...BASE, stat: num('stat',2), sr: BASE.sr!.replace('"stat":1','"stat":2') });
  expect(d.state.base).toBe('CONNECTED_UNKNOWN');
  expect(req(d, {intent: 'home', axes: ['x']}).allowed).toBe(false);
  expect(req(d, {intent:'positionVerify'}).allowed).toBe(true);
  expect(d.state.base).toBe('ALARM');
  expect(d.state.notices.limitHit).toBe('X max limit hit (input 2).');
  expect(req(d, {intent:'clearAlarm'}).allowed).toBe(true);
});

it.each([true, false])('retires the limit when verification finds a resting board (banner %s)', banner => {
  const d = idle();
  d.line('{"er":{"fb":450.01,"st":203,"msg":"Limit hit [$clear to reset] - input 2"}}');
  expect(d.state.notices.limitHit).toBeDefined();
  if (banner) {
    d.line(EN_READY_BANNER);
    expect(d.state.notices.limitHit).toBeUndefined();
  }
  expect(req(d, { intent: 'ackFault' }).allowed).toBe(true);
  d.answer(BASE);
  d.fire('verify');
  d.answer(BASE);
  expect(d.state.notices.limitHit).toBeUndefined();
  expect(req(d, { intent: 'positionVerify' }).allowed).toBe(true);
  d.line('{"sr":{"stat":2}}');
  expect(d.state.base).toBe('ALARM');
  expect(d.state.notices.limitHit).toBeUndefined();
});

it('does not name a limit input from an out-of-range number', () => {
  const d = idle();
  d.line('{"er":{"fb":450.01,"st":203,"msg":"Limit hit - input 9"}}');
  expect(d.state.fault).toMatchObject({ cause: 'exceptionReport', detail: expect.stringContaining('input 9') });
  expect(d.state.notices.limitHit).toBeUndefined();
});

it('a Stop arriving while the last verification read is in flight takes precedence over fault acknowledgement', () => {
  const d = idle();
  d.line(EN_READY_BANNER);
  expect(req(d, { intent: 'ackFault' }).allowed).toBe(true);
  d.answer(BASE);
  d.at += 250;
  d.fire('verify');
  d.answer(BASE, t => t === 'qr');
  expect(d.writing).toBe('qr');
  d.written();
  expect(req(d, { intent: 'stopJob' }).allowed).toBe(true);
  d.line(num('qr', 32));
  expect(d.state.overlays).toContain('FAULT');
  expect(d.state.notices.ackFaultRefused).toBe('Another move is still running.');
  expect(d.state.motion?.reason).toBe('stopJob');
});

it('does not acknowledge over the closing lines of a stop', () => {
  const d = idle();
  d.line(EN_READY_BANNER);
  expect(req(d, { intent: 'stopJob' }).allowed).toBe(true);
  expect(d.state.motion).not.toBeNull();
  expect(req(d, { intent: 'ackFault' }).allowed).toBe(false);
});

function stoppedSearchWithLateError(): Driver {
  const d = idle();
  req(d, { intent: 'home', axes: ['x'] });
  step(d, OK);
  req(d, { intent: 'stopJob' });
  expect(d.state.writing?.token).toBe('stat');
  d.written();
  d.line('{"r":{},"msg":"Homing error - X axis","f":[3,240,11]}');
  expect(d.state.expected[0]?.token).toBe('stat');
  d.line(num('stat', 5));
  expect(d.state.fault).toBeNull();
  return d;
}

function unconfirmedHomeStop(): Driver {
  const d = stoppedSearchWithLateError();
  d.answer({ ...BASE, stat: num('stat', 5), qr: num('qr', 31) });
  d.at += 3001;
  d.fire('motion');
  expect(d.state.fault?.cause).toBe('stopNotConfirmed');
  // Finish the in-flight stop poll before the member asks for verification.
  expect(d.answer(BASE)).toEqual(['hold']);
  expect(req(d, { intent: 'ackFault' }).allowed).toBe(true);
  return d;
}

it('keeps the interrupted search in FAULT when the planner read never answers', () => {
  const d = unconfirmedHomeStop();
  step(d, num('hold', 0));
  expect(d.writing).toBe('qr');
  d.written();
  d.fire('answer');
  expect(d.state.notices.ackFaultRefused).toBe('no answer to the qr read');
  expect(d.state.overlays).toContain('FAULT');
  expect(d.state.live.interruptedHome).toEqual(['x']);
});

it('two good pairs after an unconfirmed Home stop clear FAULT but cannot certify the axis', () => {
  const d = unconfirmedHomeStop();
  expect(d.answer(BASE)).toEqual(['hold', 'qr']);
  expect(d.state.overlays).toContain('FAULT');
  d.at += 250;
  d.fire('verify');
  expect(d.answer(BASE, token => token === 'sr')).toEqual(['hold', 'qr']);
  d.answer(BASE);
  expect(d.state.fault).toBeNull();
  expect(d.state.notices.ackFaultRefused).toBeUndefined();
  expect(d.state.live.interruptedHome).toEqual(['x']);
  expect(req(d, { intent: 'positionVerify' }).allowed).toBe(false);
});

function interruptedSearch(): Driver {
  const d = stoppedSearchWithLateError();
  d.answer({ ...BASE, stat: num('stat', 3), vel: num('vel', 0), hold: num('hold', 0), qr: num('qr', 32) });
  expect(d.state.base).toBe('CONNECTED_UNKNOWN');
  return d;
}

it('preserves the outstanding stat poll across a second EN homing error and requires verified position recovery', () => {
  const d = interruptedSearch();
  expect(req(d, { intent: 'positionVerify' }).allowed).toBe(false);
  expect(req(d, { intent: 'setMachinePosition', axes: ['y'] }).allowed).toBe(false);
  expect(req(d, { intent: 'setMachinePosition', axes: ['x'] }).allowed).toBe(true);
  d.answer({ ...BASE, stat: num('stat', 3), home: num('home', 1), hom: '{"r":{"hom":{"x":1,"y":1,"z":1}},"f":[3,0,10]}' });
  expect(d.state.base).toBe('IDLE_HOMED');
  expect(d.state.live.interruptedHome).toBeUndefined();
});

it.each([0, 1])('requires the interrupted axis in a fresh homing readback (homx %i)', x => {
  const d = interruptedSearch();
  expect(req(d, { intent: 'home', axes: ['x'] }).allowed).toBe(true);
  expect(d.state.values['hom']).toBeUndefined();
  const answers = { ...BASE, stat: num('stat', 3), vel: num('vel', 0), hold: num('hold', 0), qr: num('qr', 32),
    home: num('home', 1), hom: JSON.stringify({ r: { hom: { x, y: 1, z: 1 } }, f: [3, 0, 10] }) };
  d.answer(answers);
  if (d.state.motion) { d.fire('motion'); d.answer(answers); }
  expect(d.state.motion).toBeNull();
  expect(d.state.base).toBe(x ? 'IDLE_HOMED' : 'CONNECTED_UNKNOWN');
  expect(d.state.live.interruptedHome).toEqual(x ? undefined : ['x']);
});

it('masks unowned coordinates on reconnect to an active cycle', () => {
  const d = idle({ stat: num('stat', 5), vel: num('vel', 0), qr: num('qr', 31) });
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  expect(snapshotOf(d.state).live.mpo).toEqual({});
});

it('applies an interrupted search only to the identified board even if it now reports idle and homed', () => {
  for (const id of ['EN-1', 'EN-2']) {
    const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
    d.open(null, new Map([['EN-1', ['z']]]));
    d.answer({ ...BASE, id: JSON.stringify({ r: { id }, f: [3, 0, 10] }), home: num('home', 1) });
    if (id === 'EN-2') {
      expect(d.state.overlays).not.toContain('UNKNOWN');
      expect(snapshotOf(d.state).live.mpo).toHaveProperty('x');
      continue;
    }
    expect(d.state.overlays).toContain('UNKNOWN');
    expect(snapshotOf(d.state).live.mpo).toEqual({});
    expect(req(d, { intent: 'positionVerify' }).allowed).toBe(false);
    expect(req(d, { intent: 'setMachinePosition', axes: ['x'] }).allowed).toBe(false);
    expect(req(d, { intent: 'setMachinePosition', axes: ['z'] }).allowed).toBe(true);
    d.answer({ ...BASE, home: num('home', 1), hom: '{"r":{"hom":{"x":1,"y":1,"z":1}},"f":[3,0,10]}' });
    expect(d.state.live.interruptedHome).toBeUndefined();
    expect(d.state.overlays).not.toContain('UNKNOWN');
  }
});

it.each(['spe','spc','sps','cof','com'])('a %s start contradicts the seeded off state even after a filtered zero', key => {
  const d = idle(Object.fromEntries(['spe','spc','sps','cof','com'].map(k => [k,num(k,0)])));
  expect(d.state.live.outputsOff).toBe(true);
  d.line(JSON.stringify({ sr: { [key]: 1 } }));
  d.line(JSON.stringify({ sr: { [key]: 0 } }));
  expect(d.state.live.outputsOff).toBe(false);
});

it('re-establishes off only from one fresh complete idle report after a spindle start', () => {
  const off = { spe: 0, spc: 0, sps: 0, cof: 0, com: 0 };
  const d = idle(Object.fromEntries(Object.keys(off).map(k => [k, num(k, 0)])));
  d.at = 500;
  expect(d.intent({ intent: 'spindleOn', output: 'spindle', direction: 'cw', rpm: 800 }).allowed).toBe(true);
  expect(d.state.live.outputsOff).toBe(false);
  d.answer(BASE);
  const report = (at: number, sr: object) => {
    d.at = at;
    d.line(JSON.stringify({ sr }));
    return d.state.live.outputsOff;
  };
  expect(report(499, off)).toBe(false);
  expect(report(501, { spe: 0, spc: 0, sps: 0, cof: 0 })).toBe(false);
  expect(report(502, { ...off, hold: 6 })).toBe(false);
  expect(report(503, { ...off, hold: 0, stat: 1, vel: 0 })).toBe(true);
});

const zeros = { spe: 0, spc: 0, sps: 0, cof: 0, com: 0 };
const zeroPush = JSON.stringify({ sr: zeros });
const seed = Object.fromEntries(Object.keys(zeros).map(k => [k, num(k, 0)]));

it.each(['spindle', 'mist', 'flood', 'resume'] as const)('a zero push cannot overtake a %s answer', output => {
  const d = idle(seed);
  d.at = 501;
  const start = output === 'mist' || output === 'flood' ? { intent: 'spindleOn', output } as const
    : { intent: 'spindleOn', output: 'spindle', direction: 'cw', rpm: 800 } as const;
  expect(d.intent(start).allowed).toBe(true);
  // A tool-change restart queues the same M3 with Resume as its intent.
  if (output === 'resume') d.state = { ...d.state, writing: { ...d.state.writing!, intent: 'resume' } };
  d.at++;
  d.line(zeroPush);
  expect(d.state.live.outputsOff).toBe(false);
  d.written();
  d.at++;
  d.line(zeroPush);
  expect(d.state.live.outputsOff).toBe(false);
  d.at++;
  d.line(OK);
  expect(d.state.live.outputsRevokedAt).toBe(d.at);
  d.line(zeroPush);
  expect(d.state.live.outputsOff).toBe(false);
  d.at++;
  d.line(zeroPush);
  expect(d.state.live.outputsOff).toBe(true);
});

it('does not certify an initially running spindle from a filtered zero', () => {
  const d = idle({ ...seed, spe: num('spe', 1) });
  d.at++;
  d.line('{"sr":{"spe":0}}');
  expect(d.state.live.outputsOff).toBe(false);
  d.at++;
  d.line(zeroPush);
  expect(d.state.live.outputsOff).toBe(true);
});

it('offers reset instead of an unavailable Clear after an interrupted search in alarm', () => {
  const d = interruptedSearch();
  d.line('{"sr":{"stat":2}}');
  expect(req(d, { intent: 'home', axes: ['x'] })).toMatchObject({
    allowed: false, remedy: 'Reset or power-cycle the controller, then reload this page and connect again.',
  });
});

it.each([0, 1])('recovers interrupted X by hand only with homx %i regardless of global home 0', x => {
  const d = interruptedSearch();
  expect(req(d, { intent: 'setMachinePosition', axes: ['x', 'y', 'z'] }).allowed).toBe(true);
  d.answer({ ...BASE, stat: num('stat', 3), home: num('home', 0),
    hom: JSON.stringify({ r: { hom: { e: 0, x, y: 1, z: 1 } }, f: [3, 0, 10] }) });
  expect(d.state.live.interruptedHome).toEqual(x ? undefined : ['x']);
  expect(d.state.base).toBe(x ? 'IDLE_UNHOMED' : 'CONNECTED_UNKNOWN');
  expect(d.state.live.home).toBe(0);
  expect(d.state.notices.position?.by).toBe(x ? 'hand' : undefined);
});

it('distinguishes a prior live session from a failed search during this connection', () => {
  expect(idle({}, { unknown: true }).state.notices.previousLiveSession).toBe(true);
  expect(interruptedSearch().state.notices.previousLiveSession).toBeUndefined();
});

it.each(['home', 'setMachinePosition'] as const)('a Z-only %s resolves the search record but not a second cause of UNKNOWN', intent => {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.state = { ...d.state, unknownOnNextConnect: true };
  d.open(null, new Map([['EN-1', ['z']]]));
  d.answer(BASE);
  req(d, { intent: 'read', tokens: ['z'] });
  d.answer({ ...BASE, z: '{"r":{"z":{"am":1,"sn":0,"sx":1,"sv":500,"tn":0,"tm":100,"lb":2}},"f":[3,0,10]}' });
  expect(d.state.live.interruptedHome).toEqual(['z']);
  expect(req(d, { intent, axes: ['z'] })).toEqual({ allowed: true });
  const feedback = { ...BASE, stat: num('stat', 3), hold: num('hold', 0), vel: num('vel', 0), qr: num('qr', 32),
    home: num('home', 0), hom: '{"r":{"hom":{"x":0,"y":0,"z":1}},"f":[3,0,10]}' };
  d.answer(feedback);
  if (d.state.motion) { d.fire('motion'); d.answer(feedback); }
  expect(d.state.live.interruptedHome).toBeUndefined();
  expect(d.state.overlays).toContain('UNKNOWN');
  expect(d.state.notices.previousLiveSession).toBe(true);
  expect(req(d, { intent: 'positionVerify' }).allowed).toBe(true);
  expect(d.state.notices.previousLiveSession).toBeUndefined();
});

it('does not revive a resolved saved search on limit acknowledgement in the same connection', () => {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  const board = { ...BASE, id: '{"r":{"id":"EN-1"},"f":[3,0,10]}' };
  d.open(null, new Map([['EN-1', ['z']]]));
  d.answer(board);
  expect(d.state.live.interruptedHome).toEqual(['z']);
  expect(req(d, { intent: 'setMachinePosition', axes: ['x', 'y', 'z'] }).allowed).toBe(true);
  d.answer({ ...board, home: num('home', 0), hom: '{"r":{"hom":{"x":1,"y":1,"z":1}},"f":[3,0,10]}' });
  expect(d.state.live.interruptedHome).toBeUndefined();
  d.line('{"er":{"fb":450.01,"st":203,"msg":"Limit hit [$clear to reset] - input 2"}}');
  d.line('{"sr":{"stat":2}}');
  expect(req(d, { intent: 'ackFault' }).allowed).toBe(true);
  d.answer(board);
  d.fire('verify');
  d.answer({ ...board, stat: num('stat', 2), sr: BASE.sr!.replace('"stat":1', '"stat":2') });
  expect(d.state.live.interruptedHome).toBeUndefined();
  expect(req(d, { intent: 'positionVerify' }).allowed).toBe(true);
  expect(d.state.base).toBe('ALARM');
  expect(req(d, { intent: 'clearAlarm' }).allowed).toBe(true);
});

it('needs a second zero speed observation 250 ms later before giving stuck search guidance', () => {
  const d = idle();
  d.state = { ...d.state, base: 'CONNECTED_UNKNOWN', live: { ...d.state.live, interruptedHome: ['z'] } };
  const report = (vel: number) => d.line(JSON.stringify({ sr: { stat: 5, hold: 0, vel } }));
  report(0);
  d.at += 249;
  report(0);
  expect(d.state.live.searchStill?.confirmed).toBe(false);
  d.at++;
  d.line('{"sr":{"line":3}}');
  expect(d.state.live.searchStill?.confirmed).toBe(false);
  report(0);
  expect(d.state.live.searchStill?.confirmed).toBe(true);
  report(1);
  expect(d.state.live.searchStill).toBeUndefined();
});
