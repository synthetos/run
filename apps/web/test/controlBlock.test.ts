/**
 * The Position panel's control card (owner, 2026-11-09): while the machine controls are blocked, one card says why in
 * short sentences with the way out as buttons, and the panel draws no zero or go-to-zero action at all. A passing
 * state (identifying, no status for a moment, a job or a move) is not a block. The status line is plain text.
 */
import { w12 } from '@synthetos/safety';
import { homeStopTrace } from './ackTrace.ts';
import { describe, expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { createWorkspaceModel, INITIAL_LIVE_VIEW, type LiveActions, type LiveView } from '../src/workspace/model.ts';
import { noticeAction, buildText, controlBlock, type BlockContext } from '../src/workspace/controlBlock.ts';
import { PositionPanel } from '../src/workspace/views/RunView.tsx';
import { observingElsewhere } from '../src/workspace/tabControl.ts';
import { UnknownModal } from '../src/workspace/unknownModal.ts';
import { stripStatus } from '../src/workspace/status.ts';
import { motionUi } from '../src/workspace/motion.ts';

type Snapshot = NonNullable<LiveView['message']>['snapshot'];

function snap(extra: Record<string, unknown> = {}): Snapshot {
  return {
    base: 'IDLE_UNHOMED',
    overlays: [],
    primaryOverlay: null,
    identity: { fb: 450.02, fv: 0.97, hp: 1, hv: 8, id: 'SIM-EN-0001' },
    classification: { dialectId: 'tinyg-en', mode: 'full', reason: 'en-approved', detail: '', upgradeOffer: false },
    live: { machineClass: 'programStop', stat: 3, hold: 0, vel: 0, home: 0, tool: 0, pos: {}, mpo: {} },
    values: {},
    notices: { adviseEstop: false },
    positionCount: { trusted: true, zeros: {}, start: null },
    motion: null,
    job: null,
    ...extra,
  } as unknown as Snapshot;
}

const READ_ONLY = { base: 'CONNECTED_UNKNOWN', overlays: ['READ_ONLY'], classification: { dialectId: 'tinyg-en', mode: 'readOnly', reason: 'en-not-approved', detail: '', upgradeOffer: false } };

function view(s: Snapshot | null, opts: { readonly flag?: boolean; readonly flasher?: boolean } = {}): LiveView {
  if (s === null) return INITIAL_LIVE_VIEW;
  return {
    ...INITIAL_LIVE_VIEW,
    message: {
      v: 3,
      kind: 'snapshot',
      snapshot: s,
      dro: { axes: [{ axis: 'x', machine: 1, work: 1, homed: null }, { axis: 'y', machine: 2, work: 2, homed: null }, { axis: 'z', machine: 3, work: 3, homed: null }], machineSource: { label: 'status report', at: null, ageMs: null, lag: 'none' }, workSource: { label: 'status report' }, units: 'mm', wcs: { code: 'G54', offsets: null, total: null }, marker: null },
      lag: { amberMs: 1000, redMs: 2000 },
      motion: opts.flag ?? true,
      flasher: opts.flasher ?? true,
    } as unknown as LiveView['message'],
  };
}

const CTX: BlockContext = { observing: false, trustOffered: false };

describe('controlBlock: the reason and the way out', () => {
  it('read only: names the build and offers Update firmware; Trust only where the trusted-build flow offers it', () => {
    const s = snap(READ_ONLY);
    expect(buildText(s)).toBe('450.02, no build id');
    const b = controlBlock(view(s), CTX);
    expect(b?.kind).toBe('not-approved');
    // Owner 150: the state in two words, one short line, the long reason behind the "?".
    expect(b?.title).toBe('Update required');
    expect(b?.lines).toEqual(['450.02 is read only in Run. Install the newest release.']);
    expect(b?.help).toBe('Its firmware build isn’t on Run’s approved list (450.02, no build id).');
    expect(b?.actions.map((a) => a.id)).toEqual(['update']);
    expect(controlBlock(view(s), { ...CTX, trustOffered: true })?.actions.map((a) => a.id)).toEqual(['trust', 'update']);
    // No flasher on this site: no Update button, and the card says so.
    const off = controlBlock(view(s, { flasher: false }), CTX);
    expect(off?.actions).toEqual([]);
    expect(off?.lines).toContain('Firmware updates are not available on this site.');
    expect(buildText(snap({ identity: { fb: 450.02, fbs: '1a2b3c4d5e6f' } }))).toBe('450.02, build 1a2b3c4d');
  });

  it('each read-only reason says its own cause in a few words, never the generic one (card, strip and control titles)', () => {
    const ro = (classification: Record<string, unknown>, extra: Record<string, unknown> = {}) => snap({ base: 'CONNECTED_UNKNOWN', overlays: ['READ_ONLY'], classification: { upgradeOffer: false, detail: 'session detail', ...classification }, ...extra });
    // [snapshot, reason, the long why, card title, card first line, actions, strip text, refusal phrase]
    const cases: [Snapshot, string, string, string, string, readonly string[], string, string][] = [
      [ro({ dialectId: 'tinyg-en', mode: 'readOnly', reason: 'flowControl' }, { live: { stat: 3, ex: 3 } }), 'flowControl', 'Its flow control setting is ex = 3, which Run doesn’t know.', 'Flow control not supported', 'Its flow control setting is ex = 3, which Run doesn’t know.', ['disconnect'], 'Flow control ex = 3 is not supported', 'flow control ex = 3 is not supported'],
      [ro({ dialectId: 'tinyg-en', mode: 'readOnly', reason: 'flowControl' }, { live: { stat: 3 } }), 'flowControl', 'Run couldn’t read its flow control setting (ex).', 'Flow control not read', 'Run couldn’t read its flow control setting (ex).', ['disconnect'], 'Flow control (ex) not read', 'flow control (ex) not read'],
      [ro({ dialectId: 'tinyg-en', mode: 'readOnly', reason: 'en-not-approved' }), 'en-not-approved', 'Its firmware build isn’t on Run’s approved list (450.02, no build id).', 'Update required', '450.02 is read only in Run. Install the newest release.', ['update'], 'Firmware 450.02 · update required', 'firmware 450.02 needs an update'],
      [ro({ dialectId: 'tinyg-440', mode: 'readOnly', reason: 'tg440-not-approved' }, { identity: { fb: 440.2 } }), 'tg440-not-approved', 'Its firmware build isn’t on Run’s approved list (440.20, no build id).', 'Update required', '440.20 is read only in Run. Install the newest release.', ['update'], 'Firmware 440.20 · update required', 'firmware 440.20 needs an update'],
      [ro({ dialectId: 'tinyg-449-stock', mode: 'readOnly', reason: 'stock-449' }, { identity: { fb: 449.01 } }), 'stock-449', 'It runs stock TinyG firmware (449.01, no build id), which Run only reads.', 'Update required', '449.01 is read only in Run. Install the newest release.', ['update'], 'Firmware 449.01 · update required', 'firmware 449.01 needs an update'],
      [ro({ dialectId: 'g2core-edge', mode: 'readOnly', reason: 'g2core-read-only' }), 'g2core-read-only', 'Run reads g2core boards but doesn’t control them yet.', 'g2core is read only', 'Run reads g2core boards but doesn’t control them yet.', [], 'Run does not control g2core yet', 'Run does not control g2core yet'],
      [ro({ dialectId: null, mode: 'readOnly', reason: 'g2core-unknown-build' }, { identity: { fb: 101.5 } }), 'g2core-unknown-build', 'Run doesn’t know this g2core build (101.50, no build id).', 'Unknown g2core build', 'Run doesn’t know this g2core build (101.50, no build id).', ['disconnect'], 'Unknown g2core build 101.50', 'unknown g2core build 101.50'],
      [ro({ dialectId: null, mode: 'readOnly', reason: 'probeFailed' }, { identity: {} }), 'probeFailed', 'Run couldn’t read the board’s identity.', 'Board not identified', 'Run couldn’t read the board’s identity.', ['disconnect'], 'Board identity not read', 'board identity not read'],
      [ro({ dialectId: null, mode: 'readOnly', reason: 'conflict' }), 'conflict', 'Run couldn’t tell which firmware this board runs.', 'Board not identified', 'Run couldn’t tell which firmware this board runs.', ['disconnect'], 'Firmware not identified', 'firmware not identified'],
    ];
    for (const [s, reason, why, title, line, actions, strip, phrase] of cases) {
      const b = controlBlock(view(s), CTX);
      expect(b?.reason, reason).toBe(reason);
      expect(b?.title, reason).toBe(title);
      expect(b?.lines[0], reason).toBe(line);
      // The long reason stays one tap away: in the card's "?" when the line is the short one.
      if (line !== why) expect(b?.help, reason).toBe(why);
      expect(b?.actions.map((a) => a.id), reason).toEqual(actions);
      expect(b?.detail, reason).toBe('session detail');
      expect(stripStatus(view(s), null).text, reason).toBe(strip);
      expect(motionUi(view(s)).reason, reason).toBe(`Read only: ${phrase}.`);
    }
    // Replies with no values: the $jv hint.
    expect(controlBlock(view(cases[7]?.[0] as Snapshot), CTX)?.lines).toContain('If its replies carry no values, set $jv to 4 on TinyG.');
    // The flow-control card says how to fix it by hand (a write of ex is forbidden today, SAFETY H61).
    expect(controlBlock(view(cases[0]?.[0] as Snapshot), CTX)?.lines[1]).toBe('Set ex to 1 (XON/XOFF) with another program, then connect again.');
  });

  it('each other block has its reason and one way out', () => {
    expect(controlBlock(view(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'] })), CTX)?.kind).toBe('unknown');
    expect(controlBlock(view(snap({ base: 'ALARM' })), CTX)?.actions.map((a) => a.id)).toEqual(['clear-alarm']);
    expect(controlBlock(view(snap({ overlays: ['NEEDS_REVIEW'] })), CTX)?.actions.map((a) => a.id)).toEqual(['review']);
    expect(controlBlock(view(snap({ base: 'BLOCKED' })), CTX)?.actions.map((a) => a.id)).toEqual(['machines']);
    expect(controlBlock(view(snap({ overlays: ['LOST'] })), CTX)).toMatchObject({
      lines: ['Check the cable and the power, then press Reconnect.'], actions: [{ id: 'reconnect', label: 'Reconnect' }] });
    expect(controlBlock(view(snap({ overlays: ['FAULT'] })), CTX)?.kind).toBe('fault');
    expect(controlBlock(view(snap({ overlays: ['ORPHANED_MOTION'] })), CTX)?.kind).toBe('orphaned');
    expect(controlBlock(view(snap({ classification: { dialectId: null, mode: 'readOnly', reason: 'conflict', detail: '', upgradeOffer: false } })), CTX)?.kind).toBe('unidentified');
    expect(controlBlock(view(snap(), { flag: false }), CTX)?.kind).toBe('flag-off');
    expect(controlBlock(view(null), { ...CTX, observing: true })?.kind).toBe('observer');
    expect(controlBlock(view(null), CTX)).toBeNull();
  });

  it('a passing state is not a block: its controls stay, disabled', () => {
    for (const extra of [{}, { base: 'IDENTIFYING', classification: null }, { overlays: ['STALE'] }, { base: 'RUNNING' }, { base: 'JOGGING' }, { base: 'HOMING' }]) {
      expect(controlBlock(view(snap(extra)), CTX), JSON.stringify(extra)).toBeNull();
    }
  });
});

describe('the Position panel', () => {
  function model(s: Snapshot, opts: { readonly flag?: boolean; readonly flasher?: boolean } = {}) {
    const m = createWorkspaceModel();
    m.live.value = view(s, opts);
    m.actions.value = { ...({} as LiveActions), motion: () => Promise.resolve(null), disconnect: () => undefined } as LiveActions;
    return m;
  }

  it('offers Clear for a witnessed Home alarm without offering position verification', () => {
    const s = snap({ base: 'ALARM', primaryOverlay: 'UNKNOWN', overlays: ['UNKNOWN'],
      live: { ...snap().live, interruptedHome: ['x'], homeAlarm: 'clearable', machineClass: 'alarm', stat: 2 } });
    const html = renderToString(h(PositionPanel, { model: model(s) }));
    expect(html).toContain('Clear alarm');
    expect(html).not.toContain('unknown-verify');
    expect(html).not.toContain('Reset or power-cycle');
  });

  it('shows the interrupted-search way out in Position when an alarm prevents the machine check', () => {
    const s = snap({ base: 'ALARM', primaryOverlay: 'UNKNOWN', overlays: ['UNKNOWN'],
      live: { ...snap().live, interruptedHome: ['x'], machineClass: 'alarm', stat: 2 } });
    const html = renderToString(h(PositionPanel, { model: model(s) }));
    expect(html).toContain('Reset or power-cycle the controller, then reload this page and connect again.');
    expect(html).not.toContain('Clear alarm');
    expect(html).not.toContain('unknown-verify');
  });

  it('read only: the card with Update firmware at the top, no zero or go-to-zero drawn, no pill, no disclosure', () => {
    const html = renderToString(h(PositionPanel, { model: model(snap(READ_ONLY)) }));
    expect(html).toContain('data-region="control-block"');
    expect(html).toContain('data-block="not-approved"');
    expect(html).toContain('(450.02, no build id)');
    expect(html).toContain('data-action="block-update"');
    expect(html).not.toContain('data-machine-control="zero"');
    expect(html).not.toContain('data-position="gate"');
    expect(html).not.toContain('Where these numbers come from');
    expect(html).toContain('data-position="status"');
  });

  it('UNKNOWN: one question on connect with real buttons (no banner); the panel keeps a small way back to it, and no zero actions', () => {
    const m = model(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN' }));
    const html = renderToString(h(PositionPanel, { model: m }));
    expect(html).toMatch(/data-position="unknown"[\s\S]*data-action="unknown-ask"[^>]*>Check…</);
    expect(html).not.toContain('data-machine-control="zero"');
    const modal = renderToString(h(UnknownModal, { model: m }));
    expect(modal).toContain('Has the machine moved since last time?');
    expect(modal).toMatch(/data-action="unknown-verify"[^>]*>It hasn't moved</);
    expect(modal).toContain('data-action="unknown-later"');
  });

  // Owner 164 (2026-11-19): READ_ONLY allows reads and stops only (SAFETY §4.1), so the session refuses "It hasn't
  // moved" there and the question could never close. The card's Update firmware is the way out; the update restarts
  // the board, so the question comes back on a board that can answer it.
  it('read only and UNKNOWN together: the card only, no question it could not answer and no way back to one', () => {
    const m = model(snap({ ...READ_ONLY, overlays: ['READ_ONLY', 'UNKNOWN'], primaryOverlay: 'UNKNOWN' }));
    const panel = renderToString(h(PositionPanel, { model: m }));
    expect(panel).toContain('data-block="not-approved"');
    expect(panel).not.toContain('data-action="unknown-ask"');
    expect(renderToString(h(UnknownModal, { model: m }))).toBe('');
  });

  it('another tab controls the machine: the card says so', () => {
    observingElsewhere.value = true;
    try {
      const m = createWorkspaceModel();
      const html = renderToString(h(PositionPanel, { model: m }));
      expect(html).toContain('data-block="observer"');
      expect(html).toContain('Another tab controls the machine.');
    } finally {
      observingElsewhere.value = false;
    }
  });

  it('names the axes still missing after a Z search despite the overall home bit', () => {
    const s = snap({ live: { ...snap().live, home: 1 }, missingSwitchAxes: ['x', 'y'], notices: { homedAxes: ['z'] } });
    expect(motionUi(view(s)).homed).toBe(false);
    expect(renderToString(h(PositionPanel, { model: model(s) }))).toContain('X and Y not homed');
  });

  it('a normal board: plain status, "G54 · Tool T0" and "Not homed" under it, with the X, Y and Z actions on its row', () => {
    const html = renderToString(h(PositionPanel, { model: model(snap()) }));
    expect(html).not.toContain('data-region="control-block"');
    // The words of the line, without the help copy that opens from "Not homed" (W34).
    const start = html.indexOf('<span class="pos-status-line"');
    const line = html.slice(start, html.indexOf('<span class="dro-actions', start)).replace(/<span class="help-copy"[\s\S]*?<\/span>/, '');
    expect(line.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()).toMatch(/^G54 · Tool T0 Not homed/);
    expect(html).not.toContain('class="tag');
    expect(html).toContain('help-trigger help-words');
    // The all-axes actions sit in the status row, in the actions column.
    expect(html).toMatch(/class="dro-row pos-status-row"[\s\S]*class="dro-actions pos-all"/);
    expect((html.match(/data-machine-control="zero"/g) ?? []).length).toBe(8);
  });
});

it('Position names no axis when none is homed, and the units stand over the numbers', () => {
  const model = createWorkspaceModel();
  model.live.value = view(snap({ missingSwitchAxes: ['x', 'y', 'z'] }));
  const html = renderToString(h(PositionPanel, { model }));
  expect(html).toContain('>Not homed</button>');
  expect(html).not.toContain('X, Y and Z not homed');
  expect(html).toMatch(/role="columnheader"><span class="sr-only">Work, <\/span>mm</);
});

describe('competing reasons for the control card', () => {
  // Only one base state is possible. The other reasons can coexist with any base.
  const reasons = [
    ['disconnected', 'observer'], ['disabled', 'flag-off'], ['LOST', 'lost'], ['FAULT', 'fault'],
    ['ORPHANED_MOTION', 'orphaned'], ['identifying', null], ['READ_ONLY', 'not-approved'],
    ['STALE', null], ['UNKNOWN', 'unknown'], ['NEEDS_REVIEW', 'needs-review'],
    ['BLOCKED', 'wrong-board'], ['ALARM', 'alarm'],
  ] as const;
  for (const [i, [first, kind]] of reasons.entries()) {
    for (const [second] of reasons.slice(i + 1)) {
      if (first === 'BLOCKED' || (first === 'disconnected' && ['BLOCKED', 'ALARM'].includes(second))) continue;
      it(`checks ${first} before ${second}`, () => {
        const pair: string[] = [second, first];
        const overlays = pair.filter(r => ['LOST', 'FAULT', 'ORPHANED_MOTION', 'READ_ONLY', 'STALE', 'UNKNOWN', 'NEEDS_REVIEW'].includes(r));
        const base = first === 'disconnected' ? 'NOT_CONNECTED' : ['BLOCKED', 'ALARM'].includes(second) ? second : 'IDLE_HOMED';
        const board = snap({ base, overlays, ...(pair.includes('identifying') ? { classification: null } : {}) });
        const card = controlBlock(view(board, { flag: !pair.includes('disabled') }), { ...CTX, observing: true });
        expect(card?.kind ?? null).toBe(kind);
      });
    }
  }
  it.each(['IDENTIFYING', 'READING', 'OPENING', 'PORT_REQUEST'])('waits in %s even with a classification', base => {
    expect(controlBlock(view(snap({ ...READ_ONLY, base })), CTX)).toBeNull();
  });
});

it('offers fault verification, its refusal and the cause through Clear alarm', () => {
  const notices = { limitHit: 'X max limit hit (input 2).', ackFaultRefused: 'hold is 4' };
  const fault = controlBlock(view(snap({ overlays: ['FAULT'], notices })), CTX);
  expect(fault?.actions.map(a => a.id)).toEqual(['ack-fault', 'disconnect']);
  expect(fault?.lines).toContain('Use Stop job at the top first.');
  expect(fault?.lines).not.toContain(notices.ackFaultRefused);
  expect(controlBlock(view(snap({ base: 'ALARM', notices })), CTX)?.lines).toContain(notices.limitHit);
});

it.each([
  ['hold is 6 and the planner has 11 of 32 buffers free: the board is paused with moves waiting', 'The board is paused with moves still waiting.'],
  ['hold is 4 and the planner has 11 of 32 buffers free: the board has not stopped', 'The board has not stopped.'],
])('after a refused acknowledgement the card says what the board is doing: %s', (ackFaultRefused, line) => {
  const lines = controlBlock(view(snap({ overlays: ['FAULT'], notices: { ackFaultRefused } })), CTX)?.lines;
  expect(lines?.slice(-2)).toEqual([line, 'Use Stop job at the top first.']);
});

it('names the reset, not Stop job, for leftover moves that Stop job would only pause', () => {
  const ackFaultRefused = 'hold is 6 and the planner has 11 of 32 buffers free: the board is paused with moves waiting';
  const lines = controlBlock(view(snap({ overlays: ['FAULT', 'ORPHANED_MOTION'], fullStop: false, notices: { ackFaultRefused } })), CTX)?.lines;
  expect(lines?.slice(-2)).toEqual(['The board is paused with moves still waiting.', 'Reset or power-cycle the controller, then reload this page and connect again.']);
  expect(lines).not.toContain('Use Stop job at the top first.');
});

it('names neither for a FAULT in ALARM, where there are no leftover moves', () => {
  const ackFaultRefused = 'hold is 4 and the planner has 11 of 32 buffers free: the board has not stopped';
  const lines = controlBlock(view(snap({ base: 'ALARM', overlays: ['FAULT'], fullStop: false, notices: { ackFaultRefused } })), CTX)?.lines;
  expect(lines?.at(-1)).toBe('The board has not stopped.');
});

describe('Stop not confirmed during a homing search', () => {
  function card(ackFaultRefused?: string, cause = 'stopNotConfirmed') {
    return controlBlock(view(snap({
      overlays: ['FAULT'], fault: { cause, detail: 'the controller did not report the hold within 3 s' },
      live: { stat: 5, hold: 0, qr: 31, interruptedHome: ['z'] }, notices: { ackFaultRefused },
    })), CTX);
  }

  const reset = 'Reset or power-cycle the controller, then reload this page and connect again.';
  it('replaces the Stop loop on the first short planner read, keeping the refusal and exits', () => {
    const { before, refused, recovered } = homeStopTrace('short');
    expect(controlBlock(view(before), CTX)?.lines).not.toContain(reset);
    const failed = controlBlock(view(refused), CTX);
    expect(recovered.base).toBe('CONNECTED_UNKNOWN');
    expect(recovered.live.interruptedHome).toEqual(['x']);
    expect(controlBlock(view(recovered), CTX)?.kind).toBe('unknown');
    expect(failed?.lines).toContain('The board has not stopped.');
    expect(failed?.lines.join(' ').split(reset)).toHaveLength(2);
    expect(failed?.lines).not.toContain('Use Stop job at the top first.');
    expect(failed?.actions.map(a => a.id)).toEqual(['ack-fault', 'disconnect']);
  });

  it('does not ask for a reset when Stop begins between verification polls', () => {
    const lines = card('Another move is still running.')?.lines;
    expect(lines).not.toContain(reset);
    expect(lines).toContain('Use Stop job at the top first.');
  });

  it('keeps the missing-read reason alongside the reset path', () => {
    const { refused, recovered } = homeStopTrace('missing');
    expect(recovered.base).toBe('CONNECTED_UNKNOWN');
    expect(recovered.live.interruptedHome).toEqual(['x']);
    const failed = controlBlock(view(refused), CTX);
    expect(failed?.lines).toContain('No answer from the board.');
    expect(failed?.lines.join(' ').split(reset)).toHaveLength(2);
  });

  it('does not redirect an unrelated fault just because there is a saved search', () => {
    expect(card('no answer to the qr read', 'exceptionReport')?.lines).toContain('Use Stop job at the top first.');
  });
});

it('keeps the failed job cause in the Job readout', () => {
  const message = 'The job ended. X max limit hit (input 2).';
  const strip = stripStatus(view(snap({ job: { phase: 'failed', message } })), null);
  expect(strip.readouts.find(row => row.label === 'Job')?.value).toBe(message);
});

it('waits for the motion and the job stop before offering verification', () => {
  for (const pending of [{ motion: { phase: 'finish' } }, { job: { stopping: true } }]) {
    const fault = controlBlock(view(snap({ overlays: ['FAULT'], ...pending })), CTX);
    expect(fault?.actions.map(a => a.id)).toEqual(['disconnect']);
  }
});

it('never substitutes another notice’s recovery action', () => {
  const fault = controlBlock(view(snap({ overlays: ['FAULT'] })), CTX);
  const alarm = controlBlock(view(snap({ base: 'ALARM' })), CTX);
  expect(noticeAction('fault', alarm)).toBeUndefined();
  expect(noticeAction('alarm', fault)).toBeUndefined();
  expect(noticeAction('settings-defaulted', alarm)).toBeUndefined();
  expect(noticeAction('unexpected-response', fault)?.id).toBe('ack-fault');
  expect(noticeAction('fault', controlBlock(view(snap({ overlays: ['FAULT'], ackVerifying: true })), CTX))).toBeUndefined();
});

it('keeps the connected fault card and strip on the same stop warning', () => {
  const overlays = ['FAULT'];
  const live = view(snap({ overlays, fault: {cause:'stopNotConfirmed',kind:'integrity',detail:w12(),at:1} }));
  expect(stripStatus(live, null).text).toBe(w12());
  expect(controlBlock(live, CTX)?.lines[0]).toBe(w12());
});

it('keeps reconnect advice on the lost control card even with a stop fault', () => {
  const live = view(snap({ overlays: ['LOST','FAULT'], fault: {cause:'stopNotConfirmed',kind:'integrity',detail:w12(),at:1} }));
  expect(controlBlock(live, CTX)).toMatchObject({
    kind: 'lost', lines: ['Check the cable and the power, then press Reconnect.'], actions: [{id:'reconnect'}],
  });
});
