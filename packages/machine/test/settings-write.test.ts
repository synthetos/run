/**
 * Settings writes in the machine session (SAFETY §4.6, H57-H63, T-S95..T-S99,
 * amendment 2026-11-02): one token at a time, each answer awaited before any
 * other line, the idle gate read right before each write, the read-back,
 * refusals that never write, forbidden keys, and the write gate's own
 * `setting` command kind.
 */
import { describe, expect, it } from 'vitest';
import type { ApprovedBuilds } from '@synthetos/protocol';
import { PHASE_1_RELEASE, PHASE_1_SETTINGS_RELEASE } from '@synthetos/safety';
import { TINYG_440, TINYG_EN } from '@synthetos/protocol';
import { checkWrite, gateTokens, judgeGate, MachineSession, phase1WriteVerdict, sessionSettings, settingLine, settingRefusal, wireNumber, type SessionEffect } from '../src/index.ts';
import { ready as loadedJob, value } from './jobLayerHarness.ts';
import { Driver, EN_ANSWERS } from './sessionDriver.ts';
import { harness } from './sessionHarness.ts';
import { PORT, shown } from './simTransport.ts';

const EN_APPROVED: ApprovedBuilds = {
  environment: 'staging',
  builds: [{ channel: 'bench', dialect: 'tinyg-en', fb: 450.01, fbs: null, commit: 'e'.repeat(40), note: 'test' }],
};

const ANSWERS: Readonly<Record<string, string>> = { ...EN_ANSWERS, unit: '{"r":{"unit":1},"f":[3,0,10]}' };
const GATE_LINES = ['{"stat":null}', '{"hold":null}', '{"vel":null}', '{"qr":null}', '{"unit":null}'];

function ready(options: { release?: typeof PHASE_1_RELEASE; manifest?: ApprovedBuilds | null } = {}): Driver {
  const d = new Driver({ release: options.release ?? PHASE_1_SETTINGS_RELEASE, ...(options.manifest === null ? {} : { manifest: options.manifest ?? EN_APPROVED }) });
  d.open();
  d.answer(ANSWERS);
  expect(d.state.base).toBe('CONNECTED_UNKNOWN');
  return d;
}

const lineEffects = (effects: readonly SessionEffect[]) => effects.filter((e) => e.kind === 'writeLine') as Extract<SessionEffect, { kind: 'writeLine' }>[];

/** Answers the gate reads from `answers`, then stops at the settings line (not yet written). */
function passGate(d: Driver, answers: Readonly<Record<string, string>> = ANSWERS): void {
  d.answer(answers, (token) => d.state.writing?.purpose === 'setting' || d.state.writing?.purpose === 'readback' || token === '');
}

describe('settings writes: the gates before anything is written', () => {
  it('Phase 1 (no settings release) denies them; the settings release on an unapproved (READ_ONLY) board denies them', () => {
    const p1 = ready({ release: PHASE_1_RELEASE });
    expect(p1.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 })).toMatchObject({ allowed: false, reason: 'Not available in this release.' });
    const ro = ready({ manifest: null });
    expect(ro.state.overlays).toContain('READ_ONLY');
    expect(ro.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 })).toMatchObject({ allowed: false });
    for (const d of [p1, ro]) expect(d.lines().some((l) => l.includes('1234'))).toBe(false);
  });

  it('forbidden, identity, read-only and unreviewed keys are refused at the intent, and nothing is written', () => {
    const d = ready();
    const cases: [string, number][] = [
      ['hv', 8], ['fb', 450.01], ['fv', 0.97], ['id', 1], ['baud', 5], ['ex', 1], ['ej', 1], ['jv', 4], ['js', 0], ['rxm', 1], ['boot', 1], ['defa', 1],
      ['rt', 1], ['rthb', 1], ['rtfi', 5], ['rtfs', 1], ['rtflk', 1], ['rtflm', 1], ['rtflp', 1], ['rtflf', 1], ['spe', 1], ['sps', 1000], ['cof', 1], ['md', 1], ['me', 1], ['se00', 1], ['jogx', 1], ['si', 250], ['ee', 1], ['ec', 1], ['XVM', 5], ['zzz', 1],
    ];
    for (const [key, value] of cases) {
      const decision = d.intent({ intent: 'settingsWrite', key, value });
      expect(decision.allowed, key).toBe(false);
    }
    expect(d.intent({ intent: 'settingsWrite', key: 'xvm', value: Number.NaN }).allowed).toBe(false);
    expect(d.intent({ intent: 'settingsWrite', key: 'xvm', value: 1e30 }).allowed).toBe(false);
    expect(d.state.settingWrite).toBeNull();
    expect(d.lines().filter((l) => !l.endsWith(':null}') && l !== '{sr:null}')).toEqual([]);
  });

  it('the idle gate is read right before the write, and a board that is not idle, holding, moving, queued or in inches is not written', () => {
    const notIdle: [string, Record<string, string>, RegExp][] = [
      ['paused', { stat: '{"r":{"stat":3},"f":[3,0,10]}', hold: '{"r":{"hold":6},"f":[3,0,10]}' }, /^Settings are changed only while the machine is idle\.$/],
      ['running', { stat: '{"r":{"stat":5},"f":[3,0,10]}' }, /only while the machine is idle/],
      ['holding', { hold: '{"r":{"hold":4},"f":[3,0,10]}' }, /holding/],
      ['moving', { vel: '{"r":{"vel":12.5},"f":[3,0,10]}' }, /moving/],
      ['queued', { qr: '{"r":{"qr":30},"f":[3,0,10]}' }, /moves queued/],
      ['inches', { unit: '{"r":{"unit":0},"f":[3,0,10]}' }, /inches/],
      ['unreadable', { qr: '{"r":{},"f":[3,100,10]}' }, /did not answer the qr read/],
    ];
    for (const [name, patch, words] of notIdle) {
      const d = ready();
      expect(d.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 }).allowed, name).toBe(true);
      expect(d.state.settingWrite).toMatchObject({ phase: 'gate', key: 'xvm', value: 1234 });
      passGate(d, { ...ANSWERS, ...patch });
      expect(d.state.settingWrite, name).toMatchObject({ phase: 'done', outcome: 'refused' });
      expect(d.state.settingWrite?.detail, name).toMatch(words);
      expect(d.lines().some((l) => l.startsWith('{"xvm":1234')), name).toBe(false);
    }
  });
});

describe('settings writes: one at a time, the answer awaited, the read-back compared', () => {
  it.each([1, 3])('at EN stat %i writes gate GETs, then {"xvm":1234}, then reads xvm back; verified when the read-back matches', (stat) => {
    const d = ready();
    const before = d.lines().length;
    expect(d.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 }).allowed).toBe(true);
    passGate(d, { ...ANSWERS, stat: JSON.stringify({ r: { stat }, f: [3, 0, 10] }) });
    expect(d.state.writing).toMatchObject({ token: 'xvm', purpose: 'setting' });
    const written = lineEffects(d.effects).at(-1);
    expect(written).toMatchObject({ line: '{"xvm":1234}', intent: 'settingsWrite' });
    d.written();
    d.line('{"r":{"xvm":1234},"f":[3,0,10]}');
    expect(d.state.writing).toMatchObject({ token: 'xvm', purpose: 'readback' });
    d.written();
    d.line('{"r":{"xvm":1234.000},"f":[3,0,10]}');
    expect(d.state.settingWrite).toMatchObject({ id: 1, phase: 'done', outcome: 'verified', readBack: 1234, answer: { status: 0, value: 1234 } });
    expect(d.lines().slice(before)).toEqual([...GATE_LINES, '{"xvm":1234}', '{"xvm":null}']);
    expect(d.state.values['xvm']).toMatchObject({ value: 1234, status: 0 });
  });

  it('a second write is refused until the first is done, then accepted with the next id', () => {
    const d = ready();
    expect(d.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 }).allowed).toBe(true);
    expect(d.intent({ intent: 'settingsWrite', key: 'yvm', value: 1000 })).toMatchObject({ allowed: false, reason: 'One setting at a time: the last write has not finished.' });
    passGate(d);
    d.written();
    expect(d.intent({ intent: 'settingsWrite', key: 'yvm', value: 1000 }).allowed).toBe(false);
    d.line('{"r":{"xvm":1234},"f":[3,0,10]}');
    expect(d.intent({ intent: 'settingsWrite', key: 'yvm', value: 1000 }).allowed).toBe(false);
    d.written();
    d.line('{"r":{"xvm":1234},"f":[3,0,10]}');
    expect(d.intent({ intent: 'settingsWrite', key: 'yvm', value: 1000 }).allowed).toBe(true);
    expect(d.state.settingWrite).toMatchObject({ id: 2, key: 'yvm', phase: 'gate' });
  });

  it('nothing else is written while the write is unanswered: a read asked for meanwhile waits for the answer (EEPROM stall)', () => {
    const d = ready();
    d.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 });
    passGate(d);
    d.written();
    const linesBefore = d.lines().length;
    expect(d.intent({ intent: 'read', tokens: ['posx'] }).allowed).toBe(true);
    expect(d.lines().length).toBe(linesBefore);
    expect(d.state.writing).toBeNull();
    d.line('{"r":{"xvm":1234},"f":[3,0,10]}');
    // The read-back goes first (it was queued ahead), then the read.
    expect(d.lines().slice(linesBefore)).toEqual(['{"xvm":null}']);
  });

  it('a read-back that differs is a mismatch; a non-zero answer is rejected and nothing is read back', () => {
    const m = ready();
    m.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 });
    passGate(m);
    m.written();
    m.line('{"r":{"xvm":1234},"f":[3,0,10]}');
    m.written();
    m.line('{"r":{"xvm":1200},"f":[3,0,10]}');
    expect(m.state.settingWrite).toMatchObject({ outcome: 'mismatch', readBack: 1200 });
    expect(m.state.settingWrite?.detail).toMatch(/reads back 1200, not 1234/);

    const r = ready();
    r.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 });
    passGate(r);
    r.written();
    r.line('{"r":{},"f":[3,108,10]}');
    expect(r.state.settingWrite).toMatchObject({ outcome: 'rejected', answer: { status: 108 } });
    expect(r.lines().at(-1)).toBe('{"xvm":1234}');
  });

  it('an er 106 while the write is answered is a refusal of that write, not a FAULT', () => {
    const d = ready();
    d.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 });
    passGate(d);
    d.written();
    d.line('{"er":{"fb":450.01,"st":106,"msg":"COMMAND_NOT_ACCEPTED - Can\'t save when moving"}}');
    expect(d.state.overlays).not.toContain('FAULT');
    d.line('{"r":{"xvm":1234},"f":[3,106,10]}');
    expect(d.state.settingWrite).toMatchObject({ outcome: 'rejected', exception: 106 });
  });

  it('TinyG 450.02: a write refused with 117 during a job says so; an er 118 after start-up is a notice, never a FAULT', () => {
    const j = ready();
    j.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 });
    passGate(j);
    j.written();
    j.line('{"r":{},"f":[3,117,10]}');
    expect(j.state.settingWrite).toMatchObject({ outcome: 'rejected', answer: { status: 117 } });
    expect(j.state.settingWrite?.detail).toMatch(/a job is running or has moves queued \(status 117\)\. Nothing changed/);

    const n = ready();
    // The firmware's own text (config.c, 450.02): "Settings restored to defaults - " and up to 8 tokens.
    n.line('{"er":{"fb":450.02,"st":118,"msg":"Settings restored to defaults - 1mi,xvm (+2 more)"}}');
    expect(n.state.overlays).not.toContain('FAULT');
    expect(n.state.notices.settingsDefaulted).toMatchObject({ text: 'Settings restored to defaults - 1mi,xvm (+2 more)' });

    // Right after a reset the board is not identified yet (no dialect, the probe at its first line): still a notice.
    const early = new Driver({ release: PHASE_1_SETTINGS_RELEASE, manifest: EN_APPROVED });
    early.open();
    early.line('{"er":{"fb":450.02,"st":118,"msg":"Settings restored to defaults - xvm"}}');
    expect(early.state.overlays).not.toContain('FAULT');
    expect(early.state.notices.settingsDefaulted?.text).toBe('Settings restored to defaults - xvm');

    // 90 (a setting with no valid value, sent right after 118) and any other exception are still a FAULT.
    const f = ready();
    f.line('{"er":{"fb":450.02,"st":90,"msg":"Config assertion failure - xvm"}}');
    expect(f.state.overlays).toContain('FAULT');
  });

  it('an unanswered write is unconfirmed (STALE), and a FAULT or a lost link interrupts a write in progress', () => {
    const t = ready();
    t.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 });
    passGate(t);
    t.written();
    t.fire('answer');
    expect(t.state.settingWrite).toMatchObject({ outcome: 'unconfirmed' });
    expect(t.state.overlays).toContain('STALE');

    const f = ready();
    f.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 });
    passGate(f);
    f.written();
    f.line('{"r":{"nobody":1},"f":[3,0,10]}');
    expect(f.state.overlays).toContain('FAULT');
    expect(f.state.settingWrite).toMatchObject({ outcome: 'interrupted' });

    const l = ready();
    l.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 });
    l.feed({ type: 'linkLost', epoch: l.state.epoch, at: 0 });
    expect(l.state.settingWrite).toMatchObject({ outcome: 'refused' });
  });
});

describe('the write gate: settings lines are their own command kind', () => {
  const enc = (s: string) => new TextEncoder().encode(s);

  it('a settings line is refused unless the context says it is the write being made', () => {
    expect(phase1WriteVerdict(enc('{"xvm":1234}\n'), { readable: () => true, enqAllowed: false })).toMatchObject({ ok: false, reason: 'settings writes are not allowed in this release' });
    expect(phase1WriteVerdict(enc('{"xvm":1234}\n'), { readable: () => true, enqAllowed: false, settingWritable: () => false })).toMatchObject({ ok: false });
    expect(phase1WriteVerdict(enc('{"xvm":1234}\n'), { readable: () => true, enqAllowed: false, settingWritable: (k, v) => k === 'xvm' && v === 1234 })).toEqual({ ok: true, kind: 'setting', token: 'xvm' });
    for (const bad of ['{"xvm":1e3}\n', '{"xvm":"1"}\n', '{"xvm":1234,"hv":8}\n', '{xvm:1234}\n', '{"xvm":1234}', '{"xvm":-}\n', '{"XVM":1}\n']) {
      expect(phase1WriteVerdict(enc(bad), { readable: () => true, enqAllowed: false, settingWritable: () => true }).ok, bad).toBe(false);
    }
  });

  it('checkWrite: denied without the settings release; refused when the line is not the current write, or issued as a read', () => {
    const d = ready();
    d.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 });
    passGate(d);
    const s = d.state;
    expect(checkWrite(s, s, PHASE_1_SETTINGS_RELEASE, enc('{"xvm":1234}\n'), 'settingsWrite')).toBeUndefined();
    expect(checkWrite(s, s, PHASE_1_RELEASE, enc('{"xvm":1234}\n'), 'settingsWrite')).toMatchObject({ kind: 'denied' });
    expect(checkWrite(s, s, PHASE_1_SETTINGS_RELEASE, enc('{"xvm":1235}\n'), 'settingsWrite')).toMatchObject({ kind: 'refused' });
    expect(checkWrite(s, s, PHASE_1_SETTINGS_RELEASE, enc('{"hv":8}\n'), 'settingsWrite')).toMatchObject({ kind: 'refused' });
    expect(checkWrite(s, s, PHASE_1_SETTINGS_RELEASE, enc('{"xvm":1234}\n'), 'read')).toMatchObject({ kind: 'refused' });
    expect(checkWrite(s, s, PHASE_1_SETTINGS_RELEASE, enc('{"xvm":null}\n'), 'settingsWrite')).toMatchObject({ kind: 'refused' });
  });

  it('formats values as plain decimals and refuses what cannot be one', () => {
    expect(wireNumber(1234)).toBe('1234');
    expect(wireNumber(-12.5)).toBe('-12.5');
    expect(wireNumber(0.0001)).toBe('0.0001');
    expect(wireNumber(1e-9)).toBeNull();
    expect(wireNumber(Number.POSITIVE_INFINITY)).toBeNull();
    expect(settingLine('1sa', 1.8)).toBe('{"1sa":1.8}');
    expect(settingLine('x"y', 1)).toBeNull();
  });
});

describe('settings writes against the edge-next model with an EEPROM stall (T-S98)', () => {
  it('each write is answered before anything else is sent: no byte is lost while EEPROM is written, and the value persists', async () => {
    const h = harness('en', { device: { eepromWriteMs: 30 }, session: { manifest: EN_APPROVED, release: PHASE_1_SETTINGS_RELEASE } });
    void h.session.connect(PORT);
    await h.run(6000);
    expect(h.session.snapshot.classification).toMatchObject({ mode: 'full' });
    const device = h.device as import('@synthetos/testkit').TinyGEdgeNextModel;
    for (const [key, value] of [['xvm', 4321], ['yfr', 2345], ['zjm', 750]] as const) {
      expect(h.session.writeSetting(key, value).allowed, key).toBe(true);
      // Reads asked for while the write is in flight (the pollers do this) must wait.
      h.session.read(['posx', 'mpox']);
      await h.run(500);
      expect(h.session.snapshot.settingWrite, key).toMatchObject({ key, outcome: 'verified' });
      expect(device.settings.eeprom[key], key).toBe(value);
    }
    expect(device.eepromWrites).toBe(3);
    expect(device.eepromLostBytes).toBe(0);
    expect(h.session.snapshot.overlays).toEqual([]);
    const writes = (h.transports.at(-1)?.writes ?? []).map(shown);
    expect(writes.filter((w) => /:\d/.test(w))).toEqual(['{"xvm":4321}\\n', '{"yfr":2345}\\n', '{"zjm":750}\\n']);
  });
});

describe('settings writes: every way a write can end', () => {
  function writing(): Driver {
    const d = ready();
    d.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 });
    passGate(d);
    return d;
  }

  it('a key that is not a string is refused', () => {
    const d = ready();
    expect(d.intent({ intent: 'settingsWrite', key: 5 as never, value: 1 })).toMatchObject({ allowed: false, reason: 'Name one setting.' });
  });

  it('TG style: an er 9 with a status-0 answer is rejected (nothing saved)', () => {
    const d = writing();
    d.written();
    d.line('{"er":{"fb":450.01,"st":9,"msg":"x"}}');
    d.line('{"r":{"xvm":1234},"f":[3,0,10]}');
    expect(d.state.settingWrite).toMatchObject({ outcome: 'rejected', exception: 9 });
  });

  it('any other er while writing is still a FAULT', () => {
    const d = writing();
    d.written();
    d.line('{"er":{"fb":450.01,"st":50,"msg":"x"}}');
    expect(d.state.overlays).toContain('FAULT');
    expect(d.state.settingWrite).toMatchObject({ outcome: 'interrupted' });
  });

  it('a read-back with a non-zero status is a mismatch', () => {
    const d = writing();
    d.written();
    d.line('{"r":{"xvm":1234},"f":[3,0,10]}');
    d.written();
    d.line('{"r":{},"f":[3,100,10]}');
    expect(d.state.settingWrite?.outcome).toBe('mismatch');
    expect(d.state.settingWrite?.detail).toMatch(/read-back failed \(status 100\)/);
  });

  it('timeouts: an unanswered gate read refuses, an unanswered read-back is a mismatch', () => {
    const g = ready();
    g.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 });
    g.written();
    g.fire('answer');
    expect(g.state.settingWrite).toMatchObject({ outcome: 'refused' });
    const r = writing();
    r.written();
    r.line('{"r":{"xvm":1234},"f":[3,0,10]}');
    r.written();
    r.fire('answer');
    expect(r.state.settingWrite).toMatchObject({ outcome: 'mismatch' });
  });

  it('a damaged answer: gate refuses, write unconfirmed, read-back mismatch', () => {
    const g = ready();
    g.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 });
    g.written();
    g.line('{"r":{"stat":1');
    expect(g.state.settingWrite).toMatchObject({ outcome: 'refused' });
    const w = writing();
    w.written();
    w.line('{"r":{"xvm":12');
    expect(w.state.settingWrite).toMatchObject({ outcome: 'unconfirmed' });
    const r = writing();
    r.written();
    r.line('{"r":{"xvm":1234},"f":[3,0,10]}');
    r.written();
    r.line('{"r":{"xvm":12');
    expect(r.state.settingWrite).toMatchObject({ outcome: 'mismatch' });
  });
});

describe('settings-write helpers', () => {
  it('the gate skips hold where the dialect does not trust it', () => {
    expect(gateTokens(TINYG_EN, true)).toEqual(['stat', 'hold', 'vel', 'qr', 'unit']);
    expect(gateTokens(TINYG_440, false)).not.toContain('hold');
  });

  it('judgeGate names every unread value', () => {
    const v = judgeGate(TINYG_EN, {}, true);
    expect(v.ok).toBe(false);
    for (const w of ['stat', 'hold state', 'velocity', 'planner queue', 'units']) expect(v.detail).toContain(w);
    expect(judgeGate(TINYG_EN, { stat: 1, vel: 0, qr: TINYG_EN.limits.plannerBlocks, unit: 1 }, false).ok).toBe(true);
  });

  it('sessionSettings puts later single-token reads over the groups; settingRefusal refuses a dialect with no schema', () => {
    const values = { x: { value: { vm: 100, fr: 50 }, status: 0, at: 1 }, xvm: { value: 200, status: 0, at: 2 }, xfr: { value: 1, status: 7, at: 3 }, zzz: { value: 5, status: 0, at: 4 } };
    const s = sessionSettings('tinyg-en', values);
    expect(s['xvm']).toBe(200);
    expect(s['xfr']).toBe(50);
    expect(s['zzz']).toBeUndefined();
    expect(settingRefusal('g2core-edge', 'xvm', 1, {})).toMatch(/no settings schema/);
    expect(settingRefusal('tinyg-en', 'xvm', '1', {})).toMatch(/not a number/);
  });

  it('a 33- to 40-byte line that is not a settings write is refused', () => {
    const line = new TextEncoder().encode(`{"posx":null,"${'a'.repeat(16)}":1}\n`);
    expect(line.length).toBeGreaterThan(32);
    expect(phase1WriteVerdict(line, { readable: () => true, enqAllowed: false, settingWritable: () => true }).ok).toBe(false);
  });

  it('useApprovedBuilds is taken only while not connected', async () => {
    const h = harness('en', { session: { release: PHASE_1_SETTINGS_RELEASE } });
    expect(h.session.useApprovedBuilds(EN_APPROVED, 'note: approved')).toBe(true);
    expect(h.session.useApprovedBuilds(EN_APPROVED)).toBe(true);
    expect(h.session.log().some((e) => e.text === 'note: approved')).toBe(true);
    void h.session.connect(PORT);
    await h.run(6000);
    expect(h.session.snapshot.classification).toMatchObject({ mode: 'full' });
    expect(h.session.useApprovedBuilds(EN_APPROVED)).toBe(false);
    expect(MachineSession).toBeDefined();
  });
});

describe('settings writes and Phase 2 motion share the link, never at once', () => {
  it('a jog is refused while a setting is being written, and a setting is refused while a move is in progress', async () => {
    const { PHASE_2_RELEASE, withSettingsWrites } = await import('@synthetos/safety');
    const release = withSettingsWrites(PHASE_2_RELEASE, 'staging');
    const answers = { ...ANSWERS, home: '{"r":{"home":0},"f":[3,0,10]}' };
    const d = new Driver({ release, manifest: EN_APPROVED });
    d.open();
    d.answer(answers);
    expect(d.state.base).toBe('IDLE_UNHOMED');
    expect(d.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 }).allowed).toBe(true);
    expect(d.intent({ intent: 'jog', axes: { x: 1 }, distanceMm: 0.1, feed: 600 })).toMatchObject({ allowed: false, reason: 'A setting is being written.' });

    const m = new Driver({ release, manifest: EN_APPROVED });
    m.open();
    m.answer(answers);
    expect(m.intent({ intent: 'jog', axes: { x: 1 }, distanceMm: 0.1, feed: 600 }).allowed).toBe(true);
    expect(m.state.motion).not.toBeNull();
    expect(m.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 })).toMatchObject({ allowed: false });
  });
});

it.each([40, 30])('only publishes verified Z homing jerk to the probe gate (readback %i)', zjh => {
  const d = ready();
  expect(d.intent({ intent: 'settingsWrite', key: 'zjh', value: 40 }).allowed).toBe(true);
  passGate(d);
  d.written();
  d.line('{"r":{"zjh":40},"f":[3,0,10]}');
  d.written();
  d.line(JSON.stringify({ r: { zjh }, f: [3, 0, 10] }));
  expect(d.state.settingWrite?.outcome).toBe(zjh === 40 ? 'verified' : 'mismatch');
  expect(d.state.probeZ.settings.zjh).toBe(zjh === 40 ? 40 : null);
});

it('a partial prep without an X group still drops an older individual rate before the write', async () => {
  const d = ready();
  const s = await loadedJob();
  const axisReadings = { xvm: value(900), unit: value(1) };
  d.state = { ...d.state, job: { ...s.job!, phase: 'done', endedAt: 100, axisReadings } };
  d.at = 200;
  expect(d.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 })).toEqual({ allowed: true });
  passGate(d);
  expect(d.lines().at(-1)).toContain('{"xvm":1234}');
  expect(d.state.job?.axisReadings).toBeUndefined();
  expect(axisReadings.xvm.value).toBe(900);
});

describe('spindle speed endpoints require a fresh commanded-off pair', () => {
  function start(): Driver {
    const d = ready();
    expect(d.intent({ intent: 'read', tokens: ['p1'] }).allowed).toBe(true);
    d.answer({ ...ANSWERS, p1: '{"r":{"p1":{"csl":1000,"csh":2000}},"f":[3,0,10]}' });
    expect(d.intent({ intent: 'settingsWrite', key: 'p1csh', value: 18000 })).toEqual({ allowed: true });
    return d;
  }
  it('a conflicting push during or after the gate invalidates the write even if the push is followed by off', () => {
    for (const stage of ['gate', 'writing']) {
      const d = start();
      if (stage === 'gate') d.answer(ANSWERS, token => token === 'spc');
      else passGate(d);
      const emitted = d.state;
      const bytes = new TextEncoder().encode('{"p1csh":18000}\n');
      if (stage === 'writing') expect(checkWrite(d.state, emitted, PHASE_1_SETTINGS_RELEASE, bytes, 'settingsWrite')).toBeUndefined();
      d.line('{"sr":{"spe":1}}');
      d.line('{"sr":{"spe":0}}');
      expect(d.state.settingWrite?.phase).toBe('done');
      expect(checkWrite(d.state, emitted, PHASE_1_SETTINGS_RELEASE, bytes, 'settingsWrite')).toMatchObject({ kind: 'refused' });
    }
  });
  it('a push that agrees the spindle is off lets the range write continue', () => {
    const d = start();
    d.line('{"sr":{"spe":0,"spc":0}}');
    expect(d.state.settingWrite?.phase).toBe('gate');
    passGate(d);
    d.answer({ p1csh: '{"r":{"p1csh":18000},"f":[3,0,10]}' });
    expect(d.state.settingWrite?.outcome).toBe('verified');
  });
  it('a spindle push leaves another setting, and a range already written, to finish', () => {
    const other = ready();
    expect(other.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 })).toEqual({ allowed: true });
    other.line('{"sr":{"spe":1}}');
    expect(other.state.settingWrite).toMatchObject({ key: 'xvm', phase: 'gate' });

    const range = start();
    passGate(range);
    range.written();
    range.line('{"r":{"p1csh":18000},"f":[3,0,10]}');
    expect(range.state.settingWrite?.phase).toBe('readback');
    range.line('{"sr":{"spe":1}}');
    expect(range.state.settingWrite?.phase).toBe('readback');
    range.written();
    range.line('{"r":{"p1csh":18000},"f":[3,0,10]}');
    expect(range.state.settingWrite?.outcome).toBe('verified');
  });
  it('reads both off fields before the one write, then verifies readback', () => {
    const d = start();
    passGate(d);
    expect(d.lines().slice(-3)).toEqual(['{"spe":null}', '{"spc":null}', '{"p1csh":18000}']);
    d.answer({ p1csh: '{"r":{"p1csh":18000},"f":[3,0,10]}' });
    expect(d.state.settingWrite?.outcome).toBe('verified');
  });
  it.each([['spe', 1], ['spc', 1], ['spc', 2], ['spe', null]] as const)('rejects %s = %s', (key, value) => {
    const d = start();
    passGate(d, { ...ANSWERS, [key]: JSON.stringify({ r: { [String(key)]: value }, f: [3, 0, 10] }) });
    expect(d.state.settingWrite?.outcome).toBe('refused');
    expect(d.lines()).not.toContain('{"p1csh":18000}');
  });
});
function switchRig() {
  const d = ready();
  const modes = Object.fromEntries(['x','y','z','a'].map(axis => [axis, { value: { sn: axis === 'z' ? 1 : 0, sx: 0 }, status: 0, at: 1 }]));
  d.state = { ...d.state, values: { ...d.state.values, ...modes } };
  return d;
}

it.each([[1,0,true],[1,1,false],[2,0,false],[3,0,false],[4,0,false],[0,0,false],[1,null,false]] as const)(
  'H82 checks mode %s and input %s again after the normal gates', (mode, input, write) => {
    const d = switchRig();
    const start = d.lines().length;
    expect(d.intent({ intent: 'settingsWrite', key: 'zsn', value: 0, notFitted: true }).allowed).toBe(true);
    d.answer({ ...ANSWERS, zsn: JSON.stringify({ r: { zsn: mode }, f: [3,0,10] }), in: JSON.stringify({ r: { in: { '5': input } }, f: [3,0,10] }) });
    const lines = d.lines().slice(start);
    expect(lines.slice(0, 6)).toEqual([...GATE_LINES, '{"zsn":null}']);
    expect(lines.includes('{"zsn":0}')).toBe(write);
  },
);

it('H82 drops a delayed disable at the transport and retires the write without sending it', async () => {
  const { workspaceRuntime } = await import('../src/session/workspaceRuntime.ts');
  const { checkQueuedLine } = await import('../src/session/missingSwitch.ts');
  const d = switchRig();
  expect(d.intent({ intent: 'settingsWrite', key: 'zsn', value: 0, notFitted: true }).allowed).toBe(true);
  passGate(d, { ...ANSWERS, zsn: '{"r":{"zsn":1},"f":[3,0,10]}', in: '{"r":{"in":{"5":0}},"f":[3,0,10]}' });
  const emitted = d.state;
  const seq = emitted.writing?.seq;
  if (seq === undefined || !emitted.settingWrite?.switchGate) throw Error('missing disable');
  const item = { emitted, seq, epoch: emitted.epoch, setting: true as const, bytes: new TextEncoder().encode('{"zsn":0}\n') };
  const check = (now: number, current = emitted) => checkQueuedLine(workspaceRuntime, [current, emitted, d.config.release, item], now);
  expect(check(d.at)).toBeUndefined();
  expect(check(d.at + 501)).toMatchObject({ kind: 'denied' });
  expect(check(d.at, { ...emitted, identity: null })).toMatchObject({ kind: 'denied' });
  expect(check(d.at, { ...emitted, settingWrite: null })).toMatchObject({ kind: 'denied' });
  d.feed({ type: 'lineDropped', epoch: emitted.epoch, seq });
  expect(d.state.settingWrite).toMatchObject({ phase: 'done', outcome: 'refused' });
});

it('H82 rejects malformed input banks and non-switch keys before writing', async () => {
  const { inputForMode } = await import('../src/session/missingSwitch.ts');
  expect(inputForMode('st')).toBeUndefined();
  expect(inputForMode('zsx')).toBe(6);
  for (const bank of [null, 0, [0], {}]) {
    const d = switchRig();
    expect(d.intent({ intent: 'settingsWrite', key: 'zsn', value: 0, notFitted: true }).allowed).toBe(true);
    d.answer({ ...ANSWERS, zsn: '{"r":{"zsn":1},"f":[3,0,10]}', in: JSON.stringify({ r: { in: bank }, f: [3,0,10] }) });
    expect(d.state.settingWrite?.outcome).toBe('refused');
    expect(d.lines()).not.toContain('{"zsn":0}');
  }
});

it('passes the missing-switch request from the session command through the gate', async () => {
  const h = harness('en', { session: { manifest: EN_APPROVED, release: PHASE_1_SETTINGS_RELEASE } });
  void h.session.connect(PORT);
  await h.run(6000);
  h.session.read(['x', 'y', 'z', 'a']);
  await h.run(1000);
  expect(h.session.writeSetting('zsx', 0, true).allowed).toBe(true);
  expect(h.session.state.settingWrite?.switchGate).toEqual({});
});

it('can retry the second spindle endpoint after the spindle-off check refuses it', () => {
  const d = ready();
  expect(d.intent({ intent: 'read', tokens: ['p1'] }).allowed).toBe(true);
  d.answer({ ...ANSWERS, p1: '{"r":{"p1":{"csl":1000,"csh":2000}},"f":[3,0,10]}' });
  const write = (key: string, value: number, on: boolean) => {
    expect(d.intent({ intent: 'settingsWrite', key, value })).toEqual({ allowed: true });
    const before = d.lines().length;
    passGate(d, on ? { ...ANSWERS, spc: '{"r":{"spc":1},"f":[3,0,10]}' } : ANSWERS);
    const lines = d.lines().slice(before);
    expect(lines).toContain('{"spe":null}');
    expect(lines).toContain('{"spc":null}');
    const command = JSON.stringify({ [key]: value });
    if (on) {
      expect(lines).not.toContain(command);
      expect(d.state.settingWrite?.outcome).toBe('refused');
    } else {
      expect(lines.at(-1)).toBe(command);
      d.answer({ [key]: JSON.stringify({ r: { [key]: value }, f: [3,0,10] }) });
      expect(d.lines().at(-1)).toBe(JSON.stringify({ [key]: null }));
      expect(d.state.settingWrite?.outcome).toBe('verified');
    }
  };
  write('p1csh', 20000, false);
  write('p1csl', 5000, true);
  d.line('{"sr":{"spe":0,"spc":0}}');
  write('p1csl', 5000, false);
});
