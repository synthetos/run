import { typedLimit } from '../../../packages/machine/test/typedLimitHarness.ts';
import { setupView } from '../src/workspace/cloud/setupSync.ts';
import { selectedMachineStore } from '../src/workspace/library.ts';
import { EMPTY_SETUP_RECORD } from '@synthetos/library';
import { HomeQuick } from '../src/workspace/homing.ts';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { describe, expect, it } from 'vitest';
import { HomeSection, unknownApplies } from '../src/workspace/homing.ts';
import { createWorkspaceModel, type LiveActions, type LiveView } from '../src/workspace/model.ts';
import { homingView } from '../src/workspace/motion.ts';
import { stripStatus } from '../src/workspace/status.ts';
import { memoryDeviceSafety } from '../src/live/deviceSafety.ts';
import { positionLabel } from '../src/workspace/homeControls.ts';
import { remember, restoreMotionAnswers } from '../src/live/motionAnswers.ts';
import { UnknownChip, UnknownModal, askUnknownAgain } from '../src/workspace/unknownModal.ts';
import { snap, view, type Snapshot } from './runMotionHarness.ts';

const HOMING = { xam: 1, xsn: 0, xsx: 1, xsv: 500, xtn: 0, xtm: 100, xlb: 2, yam: 1, ysn: 1, ysx: 0, ysv: 500, yam2: 0, zam: 1, zsn: 0, zsx: 0, zsv: 0, aam: 0, asn: 0, asx: 0, asv: 0 };

function withSettings(s: Snapshot, settings: Record<string, number>, flag = true): LiveView {
  const v = view(s, flag);
  return { ...v, readout: { dialectId: 'tinyg-en', phase: { kind: 'recorded', hash: 'x' }, settings } } as LiveView;
}

function model(v: LiveView, motion = true) {
  const m = createWorkspaceModel();
  m.live.value = v;
  m.actions.value = { ...({} as LiveActions), ...(motion ? { motion: () => Promise.resolve(null) } : {}) } as LiveActions;
  return m;
}

const machineButtons = (html: string, cls: string): { disabled: boolean; text: string }[] =>
  [...html.matchAll(new RegExp(`<button\\b([^>]*data-machine-control="${cls}"[^>]*)>([^<]*)`, 'g'))].map((m) => ({ disabled: /\sdisabled(=|\s|\/|>|$)/.test(m[1] as string), text: m[2] as string }));
describe('amendment 2026-11-02: homing, offsets and the ways out of UNKNOWN (T-S104–T-S106, control allowlist)', () => {


  it('homingView: configured axes from the settings, why not otherwise, and when Home may be sent', () => {
    const hv = homingView(withSettings(snap(), HOMING), HOMING);
    expect(hv).toMatchObject({ enabled: true, reason: null, configured: ['x', 'y'], read: true, homing: false, searchMm: 102 });
    expect(hv.axes.z.reason).toBe('no switch is set for homing');
    expect(homingView(withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'] }), HOMING), HOMING).enabled).toBe(true);
    const cases: [LiveView | null, string][] = [
      [null, 'Connect a machine'],
      [withSettings(snap(), HOMING, false), 'not enabled in this build'],
      [withSettings(snap({ base: 'HOMING' }), HOMING), 'Homing.'],
      [withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['READ_ONLY'], classification: { dialectId: 'tinyg-en', mode: 'readOnly' } }), HOMING), 'Read only: firmware 450.01 is not approved.'],
      [withSettings(snap({ overlays: ['STALE'] }), HOMING), 'No status'],
      [withSettings(snap({ base: 'ALARM' }), HOMING), 'alarm'],
      [withSettings(snap({ motion: { op: 'change', phase: 'drain', hold: false, held: false, stopping: false } }), HOMING), 'Wait a moment.'],
      [withSettings(snap({ motion: { op: 'typed', phase: 'drain', hold: false, held: false, stopping: false } }), HOMING), 'A move is running'],
    ];
    for (const [v, text] of cases) expect(homingView(v, HOMING).reason, text).toContain(text);
    expect(homingView(withSettings(snap(), {}), {}).read).toBe(false);
  });
});
describe('amendment 2026-11-02: homing, offsets and the ways out of UNKNOWN (T-S104–T-S106, control allowlist)', () => {


  it('the Home tab: Home per configured axis and Home all; Set machine zero here (G28.3) offered whenever the machine is at rest (OD-13 §4)', () => {
    const live = renderToString(h(HomeSection, { model: model(withSettings(snap(), HOMING)) }));
    const buttons = machineButtons(live, 'home');
    expect(buttons.filter((b) => !b.disabled).map((b) => b.text)).toEqual(['Home', 'Home', 'Home all', 'Set machine zero here…']);
    // The switch column says min, max or none; the reason sits on the cell's title, not in the table (OD-13).
    expect(live).toContain('data-home-config="z" title="no switch is set for homing">none<');
    expect(live).not.toContain('Keep a hand');
    const none = renderToString(h(HomeSection, { model: model(withSettings(snap(), { xam: 1, xsn: 0, xsx: 0, xsv: 0, yam: 1, ysn: 0, ysx: 0, ysv: 0, zam: 1, zsn: 0, zsx: 0, zsv: 0, aam: 0, asn: 0, asx: 0, asv: 0 })) }));
    expect(machineButtons(none, 'home').filter((b) => !b.disabled).map((b) => b.text)).toEqual(['Set machine zero here…']);
    // Prerendered and without the flag: every control disabled.
    for (const html of [renderToString(h(HomeSection, { model: null })), renderToString(h(HomeSection, { model: model(withSettings(snap(), HOMING, false)) }))]) {
      expect(machineButtons(html, 'home').every((b) => b.disabled)).toBe(true);
    }
  });
});
describe('amendment 2026-11-02: homing, offsets and the ways out of UNKNOWN (T-S104–T-S106, control allowlist)', () => {


  it('the UNKNOWN question on connect offers its exits; the strip says Homing and "No reports from the board"', () => {
    const unknown = withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN' }), HOMING);
    expect(unknownApplies(unknown)).toBe(true);
    const html = renderToString(h(UnknownModal, { model: model(unknown) }));
    expect(html).toContain('data-action="unknown-verify"');
    expect(html).not.toContain('data-action="unknown-home"');
    // Set machine zero here is offered whenever the machine is at rest, switches or not (OD-13 §4).
    expect(html).toContain('data-action="unknown-position"');
    const noSwitches = withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN' }), { xam: 1, xsn: 0, xsx: 0, xsv: 0 });
    expect(renderToString(h(UnknownModal, { model: model(noSwitches) }))).toContain('data-action="unknown-position"');
    // Without motion the verify exit is still there: UNKNOWN never traps.
    const p1 = renderToString(h(UnknownModal, { model: model(withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN' }), HOMING, false)) }));
    expect(p1).toContain('data-action="unknown-verify"');
    expect(p1).not.toContain('data-action="unknown-home"');
    expect(p1).not.toContain('data-action="unknown-position"');
    expect(renderToString(h(UnknownModal, { model: model(withSettings(snap(), HOMING)) }))).toBe('');
    // READ_ONLY denies positionVerify (SAFETY §4.1): no question whose answer the session refuses (owner 164).
    const readOnly = withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['READ_ONLY', 'UNKNOWN'], primaryOverlay: 'UNKNOWN', classification: { dialectId: 'tinyg-en', mode: 'readOnly' } }), HOMING);
    expect(unknownApplies(readOnly)).toBe(false);
    expect(stripStatus(view(snap({ base: 'HOMING' })), null).title).toBe('Homing');
    expect(stripStatus(view(snap({ overlays: ['STALE'] })), null).title).toBe('No reports from the board');
  });
});

it('puts the available exits in order and keeps Later last even without homing', () => {
  const s = snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN' });
  const exits = (settings: Record<string, number>, enabled = true) => {
    const html = renderToString(h(UnknownModal, { model: model(withSettings(s, settings, enabled)) }));
    return [...html.matchAll(/data-action="unknown-([^"]+)"/g)].map(match => match[1]);
  };
  expect(exits(HOMING)).toEqual(['verify', 'position', 'later']);
  expect(exits({ xam: 1, xsn: 0, xsx: 0 })).toEqual(['verify', 'position', 'later']);
  expect(exits(HOMING, false)).toEqual(['verify', 'later']);
  expect(renderToString(h(UnknownModal, { model: null }))).toBe('');
});

it('omits homing setup only for the profile that chose no limit switches', () => {
  const m = model(withSettings(snap(), { ...HOMING, xsx: 0, ysn: 0 }));
  const prior = setupView.peek();
  const selected = selectedMachineStore.value.peek();
  const html = () => renderToString(h(HomeQuick, { model: m }));
  try {
    selectedMachineStore.set('bench');
    expect(html()).toContain('homing-setup');
    setupView.value = { ...prior, record: { ...EMPTY_SETUP_RECORD, machineId: 'bench', homing: 'none' } };
    expect(html()).not.toContain('homing-setup');
    selectedMachineStore.set('other');
    expect(html()).toContain('homing-setup');
  } finally {
    setupView.value = prior;
    selectedMachineStore.set(selected);
  }
});

it.each([true, false])('keeps the failed search visible after a stop timeout and offers recovery only at confirmed rest (%s)', interruptedRest => {
  const v = withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN',
    interruptedRest, live: { ...snap({}).live, interruptedHome: ['x'] },
    notices: { ...snap({}).notices, change: { kind: 'failed', at: 10, text: 'The machine is not homed: home again before relying on positions.' },
      motion: { kind: 'failed', at: 20, text: 'Stop not confirmed: use your E-stop.' } },
  }), HOMING);
  const html = renderToString(h(UnknownModal, { model: model(v) }));
  expect(html.includes('data-action="unknown-position"')).toBe(interruptedRest);
  expect(html).not.toContain('data-action="unknown-verify"');
  const card = renderToString(h(HomeQuick, { model: model(v) }));
  expect(card).toContain('Home all configured axes');
  expect(card).toContain('The machine is not homed:');
});

it('never offers "It hasn\'t moved" after a job was cut off, and keeps Set position (bench 201, P1-1)', () => {
  const v = withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN',
    live: { ...snap({}).live, interruptedJob: true } }), HOMING);
  const html = renderToString(h(UnknownModal, { model: model(v) }));
  expect(html).not.toContain('data-action="unknown-verify"');
  expect(html).toContain('data-action="unknown-position"');
  expect(html).toContain('data-action="unknown-later"');
});

it.each([1, 0])('says that the last job was cut off, and that the spindle is on while the board reports it (spe %i)', spe => {
  const v = withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN', notices: { previousLiveSession: true },
    live: { ...snap({}).live, spe, interruptedJob: true } }), HOMING);
  const html = renderToString(h(UnknownModal, { model: model(v) }));
  // The cut-off job comes before how the link ended: a cable pull on this page changes nothing here.
  expect(renderToString(h(UnknownModal, { model: model({ ...v, lostHere: true }) }))).toBe(html);
  expect(html).toContain('>The last job was cut off.<');
  expect(html).toContain(`>${spe ? 'The spindle is on. Stop job turns it off. ' : ''}The tool may still be in the work. Home the machine or set its position before the next job.<`);
  expect(html).not.toContain('last session ended');
  expect(html).not.toContain('Has the machine moved');
  // The question lies over the Spindle section, so its Off is in it while there is something to turn off.
  expect(html.includes('>Spindle off</button>')).toBe(spe === 1);
});

it('keeps a soft limit in the machine check without claiming a switch hit', async () => {
  const limitHit = 'The board refused part of this move because it exceeded a soft limit.';
  const board = await typedLimit();
  expect(board.session.ackFault().allowed).toBe(true);
  await board.run(3000);
  const v = withSettings(board.session.snapshot, HOMING);
  const html = renderToString(h(UnknownModal, { model: model(v) }));
  expect(html).toContain(limitHit);
  expect(html).not.toContain('last session ended');
});

it('points to reset when an interrupted search and an alarm bar all machine checks', () => {
  const v = withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN',
    live: { ...snap({}).live, machineClass: 'alarm', interruptedHome: ['x'] },
  }), HOMING);
  const html = renderToString(h(UnknownModal, { model: model(v) }));
  expect(html).toContain('Reset or power-cycle the controller, then reload this page and connect again.');
  expect(html).not.toMatch(/data-action="unknown-(home|position|verify)"/);
});

it('shows the manual position readback even when firmware leaves global home at zero', () => {
  const text = 'Machine position set to 0 here for X, Y, Z (G28.3); position read back.';
  const v = withSettings(snap({ base: 'IDLE_UNHOMED', notices: { ...snap({}).notices,
    position: { by: 'hand', at: 22 }, change: { kind: 'done', at: 22, text } } }), HOMING);
  expect(renderToString(h(HomeQuick, { model: model(v) }))).toContain(text);
});

it('does not blame the last session for a failed search on this connection', () => {
  const v = withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN',
    live: { ...snap().live, interruptedHome: ['z'] } }), HOMING);
  const html = renderToString(h(UnknownModal, { model: model(v) }));
  expect(html).not.toContain('last session ended');
  expect(html).toContain('The machine is not homed: home again before relying on positions.');
});

it('reserves the previous-session explanation for an unresolved prior session', () => {
  for (const previousLiveSession of [false, true]) {
    const v = withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN',
      notices: { ...snap({}).notices, ...(previousLiveSession ? { previousLiveSession: true as const } : {}) } }), HOMING);
    const html = renderToString(h(UnknownModal, { model: model(v) }));
    expect(html.includes('last session ended')).toBe(previousLiveSession);
    expect(html.includes('The machine may have kept moving after this page stopped.')).toBe(previousLiveSession);
  }
});

it.each([false, true])('shows only the reset exit for a failed search at stat 5 (confirmed %s)', confirmed => {
  const v = withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN',
    live: { ...snap().live, stat: 5, vel: 0, hold: 0, searchStill: { since: 0, confirmed }, interruptedHome: ['z'], machineClass: 'running' },
    notices: { change: { kind: 'failed', at: 1, text: 'Homing failed on Z. Check the home switch and its wiring.' } } }), HOMING);
  const html = renderToString(h(UnknownModal, { model: model(v) }));
  expect(html).toContain('Reset or power-cycle the controller');
  expect(html).not.toContain('data-action="unknown-position"');
  expect(html).toContain('data-action="unknown-later"');
  for (const component of [UnknownChip, HomeQuick]) {
    const card = renderToString(h(component, { model: model(v) }));
    expect(card).not.toContain('Home all configured axes');
    expect(card).not.toContain('data-region="home-quick"');
  }
});

it('does not invite a retry at stat 5 before Later, even without a failed notice', () => {
  const v = withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN',
    live: { ...snap().live, interruptedHome: ['x'], machineClass: 'running', stat: 5, hold: 0, vel: 0, qr: 32 },
  }), HOMING);
  expect(renderToString(h(UnknownChip, { model: model(v) }))).not.toContain('Home all configured axes');
});

it('keeps Home in the Position card after the board returns to rest, without first pressing Later', () => {
  const v = withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN',
    interruptedRest: true, live: { ...snap().live, interruptedHome: ['x'], machineClass: 'programStop', stat: 3, hold: 0, vel: 0, qr: 32 },
  }), HOMING);
  const card = renderToString(h(UnknownChip, { model: model(v) }));
  expect(card).toContain('Home all configured axes');
  expect(card).not.toContain('disabled');
  const question = renderToString(h(UnknownModal, { model: model(v) }));
  expect(question).not.toContain('Home all configured axes');
  expect(question).toContain('Set position…');
});

it('names the axes set immediately after C26 has been accepted', async () => {
  const v = withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN' }), HOMING);
  remember('C26');
  try {
    expect(positionLabel('Set position…', ['x', 'y'])).toBe('Set X and Y to zero here');
    for (const component of [UnknownModal, HomeSection, HomeQuick]) {
      expect(renderToString(h(component, { model: model(v) }))).toContain('Set X, Y and Z to zero here');
    }
  } finally {
    await restoreMotionAnswers(memoryDeviceSafety());
  }
});

it.each([false, true])('W6 distinguishes a reload from a cable pull on this page (%s)', lostHere => {
  const live = withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN',
    notices: { ...snap({}).notices, previousLiveSession: true } }), HOMING);
  const v = { ...live, lostHere };
  const html = renderToString(h(UnknownModal, { model: model(v) }));
  const strip = stripStatus(v, null);
  expect(html.includes('The machine may have kept moving after the connection was lost.')).toBe(lostHere);
  expect(html.includes('The machine may have kept moving after this page stopped.')).toBe(!lostHere);
  expect(strip.text).toBe(lostHere ? 'Position not verified: this page lost its connection to the board.'
    : 'Position not verified: the last session ended while connected.');
});

/** After a reload. `cut`: the board's last job was cut off. */
function reloaded(reloadBoard?: 'same' | 'different', cut = false) {
  return model(withSettings(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN',
    live: { ...snap().live, ...(cut ? { interruptedJob: true as const } : {}) },
    notices: { ...snap().notices, previousLiveSession: true, ...(reloadBoard ? { reloadBoard } : {}) } }), HOMING));
}

it.each([['same', 'Run closed while connected to this board.'], [undefined, 'The last session ended while connected']] as const)('W6 after a reload asks once (board: %s)', (board, body) => {
  const question = renderToString(h(UnknownModal, { model: reloaded(board) }));
  for (const text of ['Is the position still right?', body, 'Position is right', 'Not sure']) expect(question).toContain(text);
  expect(question).not.toContain('unknown-position');
  expect(renderToString(h(UnknownChip, { model: reloaded(board) }))).not.toContain('Set machine zero here');
});

it('W6 after a reload on another board asks nothing and shows the exits', () => {
  expect(renderToString(h(UnknownModal, { model: reloaded('different') }))).toBe('');
  const card = renderToString(h(UnknownChip, { model: reloaded('different') }));
  expect(card).toContain('Position not verified');
  expect(card).toContain('Set machine zero here');
});

it('Check… on another board says nothing about that machine having moved', () => {
  const other = reloaded('different');
  askUnknownAgain(other);
  const question = renderToString(h(UnknownModal, { model: other }));
  for (const text of ['Is the position still right?', '>Position not verified.<', 'Position is right', 'Not sure']) expect(question).toContain(text);
  expect(question).not.toMatch(/moving|moved|last session/);
  askUnknownAgain();
});

it('a page that was not reloaded keeps the question it had', () => {
  const question = renderToString(h(UnknownModal, { model: model({ ...reloaded().live.value, notReloaded: true }) }));
  for (const text of ['Has the machine moved since last time?', 'after this page stopped', 'It hasn&#39;t moved', 'unknown-position', 'Later']) {
    expect(question.replaceAll("'", '&#39;')).toContain(text);
  }
  expect(question).not.toContain('Not sure');
});

it.each(['same', 'different', undefined] as const)('a job that was cut off wins over the reload question (board: %s)', board => {
  const question = renderToString(h(UnknownModal, { model: reloaded(board, true) }));
  expect(question).toContain('The last job was cut off.');
  expect(question).toContain('unknown-position');
  expect(question).toContain('Later');
  expect(question).not.toContain('unknown-verify');
  expect(question).not.toContain('Is the position still right?');
});

/** A board that needs its position checked after an update. `later`: a connection after the one the update checked. */
function updated(state: string, epoch = 5) {
  const v = withSettings(snap({ epoch, base: 'CONNECTED_UNKNOWN', primaryOverlay: 'UNKNOWN',
    overlays: state === 'review' ? ['UNKNOWN', 'NEEDS_REVIEW'] : ['UNKNOWN'],
    live: { ...snap().live, ...(state === 'interrupted' ? { interruptedHome: ['x' as const] } : {}), ...(state === 'cut job' ? { interruptedJob: true as const } : {}) },
    notices: { ...snap().notices, positionCheckRequired: true, ...(state === 'lost' ? { previousLiveSession: true as const } : {}) },
  }), HOMING);
  return model({ ...v, message: { ...v.message,
    flash: { phase: 'done', versionCheck: { ok: state !== 'unchecked' }, checkedEpoch: state === 'later' ? epoch - 1 : epoch },
    postFlash: { phase: state === 'restore' ? 'restoreRequired' : 'clear' },
  } } as LiveView);
}

it.each(['verified', 'lost', 'restore', 'unchecked', 'review', 'interrupted', 'cut job', 'later'])('post-update position exits: %s', state => {
  const m = updated(state);
  const card = renderToString(h(UnknownChip, { model: m }));
  expect(card.includes('Home all configured axes')).toBe(state === 'verified');
  expect(card.includes('Set machine zero here')).toBe(state === 'verified');
  const question = renderToString(h(UnknownModal, { model: m }));
  expect(question.includes('data-action="unknown-later"')).toBe(state !== 'verified');
});

it('asks the question after an update once something asks for it, on that connection only', () => {
  const asked = (epoch: number) => renderToString(h(UnknownModal, { model: updated('verified', epoch) })).includes('data-action="unknown-later"');
  expect(asked(71)).toBe(false);
  askUnknownAgain(updated('verified', 71));
  expect(asked(71)).toBe(true);
  expect(asked(72)).toBe(false);
});
