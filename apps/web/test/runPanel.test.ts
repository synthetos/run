import { useJobLock } from '../src/workspace/useJobLock.ts';
import { pendingUnloads } from '../src/workspace/fileBridge.ts';
import { screenLock, WAKE_REFUSAL } from '../src/machine-worker/wakeLock.ts';
import { checkingSubject } from '../src/memberScope.ts';
import { librarySyncView } from '../src/workspace/cloud/librarySync.ts';
import { createHash } from 'node:crypto';
import { BASE_STATES, OVERLAYS } from '@synthetos/safety';
import { beforeEach, onTestFinished, expect, it, vi } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { RunPanel } from '../src/workspace/run/RunPanel.ts';
import * as confirmation from '../src/workspace/run/startConfirmation.ts';
import { activeJobStore, SEED_JOB } from '../src/workspace/jobModel.ts';
import { sendWithPlan } from '../src/workspace/zeroAdoption.ts';
import * as plans from '../src/workspace/jobUi.ts';
import { ACTIVE_JOB_PHASES } from '../src/workspace/jobUi.ts';
import type { PreviewParts } from '../src/preview/PreviewPanel.tsx';
import type { LiveActions } from '../src/workspace/model.ts';
import { job, liveModel, snap, view } from './jobFixtures.ts';
import { byAttr, one, root, text } from './tree.ts';

// Control the panel's six state slots and run effects explicitly. Commands go only to the fixture.
const hooks = vi.hoisted(() => ({
  layouts: null as (() => void)[] | null, lock: { current: null as ReturnType<typeof job> | null }, values: [] as unknown[], index: 0, effects: [] as (() => void)[], notes: [] as unknown[], events: [] as unknown[],
}));
vi.mock('preact/hooks', async original => ({
  ...await original<typeof import('preact/hooks')>(),
  useState: () => {
    const index = hooks.index++;
    return [hooks.values[index], (value: unknown) => { hooks.values[index] = value; hooks.events.push([index, value]); }];
  },
  useRef: () => hooks.lock,
  useMemo: (read: () => unknown) => read(),
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void) => hooks.effects.push(effect),
  useLayoutEffect: (effect: () => void) => (hooks.layouts ?? hooks.effects).push(effect),
}));
vi.mock('../src/workspace/notes/usePublishNotes.ts', () => ({
  usePublishNotes: (_source: string, notes: unknown[]) => { hooks.notes = notes; },
}));
vi.mock('../src/workspace/dialogs/useDialogDismiss.ts', () => ({ useDialogDismiss: () => ({ ref: { current: null } }) }));

beforeEach(() => {
  const held = vi.spyOn(screenLock, 'held').mockReturnValue(true);
  onTestFinished(() => { held.mockRestore(); screenLock.running(false); });
});

it('rechecks the sentinel on Start and does not dispatch a job on a late grant', async () => {
  const draw = matchingPlan('accepted');
  vi.mocked(screenLock.held).mockReturnValue(false);
  const request = vi.spyOn(screenLock, 'arm').mockResolvedValue();
  onTestFinished(() => request.mockRestore());
  click(draw(), 'start-job');
  await Promise.resolve();
  expect(request).toHaveBeenCalledOnce();
  expect(hooks.events.filter(e => !Array.isArray(e))).toEqual([]);
  expect(hooks.values[1]).toEqual({ refused: WAKE_REFUSAL });
  vi.mocked(screenLock.held).mockReturnValue(true);
  click(draw(), 'refused-ok');
  click(draw(), 'start-job');
  expect(hooks.events.filter(e => !Array.isArray(e))).toHaveLength(1);
});

const sample = 'G0 X1\nM30';
const past = { kind: 'outside', text: 'X exceeds travel', line: 2, past: { axis: 'X', reach: 120, limit: 100, unit: 'mm', more: 0 } };
const flags = ['plain', 'no-file', 'no-zero', 'no-job', 'jobs-off', 'motion-off', 'no-actions', 'busy', 'pending', 'loading', 'other-file',
  'blocked', 'blocked-empty', 'spindle', 'mismatch', 'unchecked', 'past', 'unhomed', 'failed', ...OVERLAYS, ...ACTIVE_JOB_PHASES];

function needsHoming(base: string, flag: string) {
  return flag === 'unhomed' || base === 'IDLE_UNHOMED';
}

function snapshot(base: string, flag: string) {
  const report = { ...job().report!, startsSpindle: flag === 'spindle', speeds: flag === 'spindle' ? [12000, 18000] : [],
    blocked: flag.startsWith('blocked'), blocks: flag === 'blocked' ? [{ line: 2, message: 'Unsupported command.' }] : [],
    travel: { confirm: flag === 'past' ? past : flag === 'unchecked' ? { kind: 'unknown', text: 'No limits', line: null } : null } };
  const phase = ['blocked-load', 'refused-load'].includes(flag) ? 'blocked'
    : ACTIVE_JOB_PHASES.has(flag) || ['loading', 'failed'].includes(flag) ? flag : 'ready';
  const unhomed = needsHoming(base, flag);
  return snap({ base, boardModes: { text: 'Absolute, mm' }, overlays: OVERLAYS.filter(o => o === flag),
    missingSwitchAxes: unhomed ? ['x', 'y', 'z'] : [],
    live: { ...snap().live, home: unhomed ? 0 : 1 },
    rxm: { busy: flag === 'busy' }, reports: { phase: flag === 'pending' ? 'pending' : 'done' },
    values: flag === 'no-zero' ? {} : snap().values,
    job: flag === 'no-job' ? null : { ...job(), report: flag === 'refused-load' ? null : report, phase, message: 'Board refused.', hash: flag === 'other-file' ? 'other' : job().hash } });
}

function scenario(base: string, flag: string, s = snapshot(base, flag)) {
  const { model } = liveModel(s);
  const v = view(s, flag !== 'jobs-off');
  model.live.value = { ...v, message: { ...v.message!, motion: flag !== 'motion-off' },
    readout: { ...v.readout, settings: { xam: 1, xsn: 0, xsx: 1, xsv: 500, xtn: 0, xtm: 100, xlb: 2 } } };
  const send = async (command: unknown) => {
    hooks.events.push(command);
    if (flag === 'send-error') throw new Error('worker disconnected');
    return flag === 'accepted' ? null : 'The job did not start. check the board. Confirm C31 to start.';
  };
  model.actions.value = flag === 'no-actions' ? null : { job: send, motion: send } as unknown as LiveActions;
  const result = { segments: { lineToVertex: [0], kinds: [] }, tools: { lines: [], tools: [] }, text: sample, hash: job().hash, bytes: new TextEncoder().encode(sample), fileLines: 2, sourceLines: [1, 2],
    fileTools: flag === 'mismatch' ? [{ number: 1, diameterMm: 6, type: 'flat', line: 1, text: 'T1' }] : [] };
  const state = flag === 'file-error' ? { status: 'error', fileName: 'part.nc', error: 'Bad file.' }
    : flag === 'no-file' ? { status: 'empty', fileName: null } : { status: 'ready', result, fileName: 'part.nc' };
  return { model, parts: { state } as unknown as PreviewParts };
}

function panel(base: string, flag: string, ticked: boolean, { modal = null, s, closed = false }: { closed?: boolean; modal?: unknown; s?: ReturnType<typeof snap> } = {}) {
  hooks.lock.current = null;
  hooks.values = [ticked, modal, null, null, 0, flag === 'failed'];
  hooks.events = [];
  const props = scenario(base, flag, s);
  if (closed) pendingUnloads.set(props.model, { epoch: props.model.live.value.message!.snapshot.epoch, id: job().id, hash: job().hash });
  return () => {
    hooks.index = 0;
    hooks.effects = [];
    return RunPanel(props);
  };
}

function click(node: ReturnType<typeof RunPanel>, action: string): void {
  const button = one(root(node), byAttr('data-action', action));
  (button.props['onClick'] as () => void)();
}

function matchingPlan(flag: string) {
  const plan = vi.spyOn(plans, 'loadPlan').mockReturnValue({ x: 10, y: 20, z: -5 });
  onTestFinished(() => plan.mockRestore());
  return panel('IDLE_HOMED', flag, false);
}

it.each(['blocked-load', 'refused-load', 'file-error'])('keeps %s blocked without submitting another load', flag => {
  const node = panel('IDLE_HOMED', flag, false)();
  for (const effect of hooks.effects) effect();
  expect(hooks.events).not.toContainEqual(expect.objectContaining({ op: 'load' }));
  expect(one(root(node), byAttr('data-ready-item', 'file')).props['data-mark']).toBe('blocked');
  expect(one(root(node), byAttr('data-action', 'start-job')).props['disabled']).toBe(true);
});

it.each([0, 50])('sends one start for two activations %i ms apart while the job is still ready', async delay => {
  const draw = matchingPlan('accepted');
  const first = draw();
  expect(renderToString(h('div', null, first))).not.toContain('confirm-start');
  expect(hooks.notes).not.toContainEqual(expect.objectContaining({ id: 'stay' }));
  click(first, 'start-job');
  if (delay) await new Promise(resolve => setTimeout(resolve, delay));
  click(first, 'start-job');
  expect(hooks.events.filter(e => !Array.isArray(e))).toEqual([
    { op: 'start', breakpoints: [], confirm: { unhomed: true, workZero: true, spindle: true, travel: null } },
  ]);
  expect(one(root(draw()), byAttr('data-action', 'start-job')).props['disabled']).toBe(true);
  for (const effect of hooks.effects) effect();
  expect(hooks.values[5]).toBe(true);
  hooks.lock.current = { ...job(), phase: 'done', startedAt: 1, endedAt: 2 };
  draw();
  for (const effect of hooks.effects) effect();
  expect(hooks.values[5]).toBe(false);
});

it('allows another start after a direct refusal is dismissed', async () => {
  const draw = matchingPlan('plain');
  click(draw(), 'start-job');
  await Promise.resolve();
  click(draw(), 'refused-ok');
  click(draw(), 'start-job');
  expect(hooks.events.filter(e => !Array.isArray(e))).toHaveLength(2);
});

it('loads once before starting, asks travel before C30 and sends exactly one confirmed start before a refusal', async () => {
  panel('IDLE_HOMED', 'no-job', false)();
  for (const effect of hooks.effects) effect();
  await Promise.resolve();
  expect(hooks.events[0]).toEqual({ op: 'load', name: 'part.nc', text: sample, c22: false });
  const draw = panel('IDLE_UNHOMED', 'past', true);
  click(draw(), 'start-job');
  expect(hooks.events).toEqual([[1, 'travel']]);
  click(draw(), 'travel-start');
  expect(hooks.events.slice(1)).toEqual([[2, past.text], [1, 'start']]);
  click(draw(), 'motion-confirm');
  await Promise.resolve();
  expect(hooks.events.slice(3)).toEqual([[1, null], [5, true],
    { op: 'start', breakpoints: [], confirm: { unhomed: true, workZero: true, spindle: true, travel: past.text } },
    [5, false], [1, { refused: 'The job did not start. check the board. Confirm C31 to start.' }]]);
  expect(text(root(draw()))).toContain('Check the board.');
});

it('preserves start refusals and clears an alarm directly', async () => {
  const failed = panel('IDLE_HOMED', 'failed', true);
  failed();
  for (const effect of hooks.effects) effect();
  expect(text(root(failed()))).toContain('Board refused.');
  expect(text(root(panel('IDLE_HOMED', 'plain', true, { modal: { refused: '' } })()))).toContain('Run stopped before the first line.');
  const alarm = panel('ALARM', 'plain', false);
  click(alarm(), 'ready-clear-alarm');
  expect(hooks.events).toEqual([ { op: 'clearAlarm' }]);
  await Promise.resolve();
});

it('asks before homing and sends only the requested travel axis', async () => {
  const draw = panel('IDLE_UNHOMED', 'past', true);
  const travel = one(root(draw()), byAttr('data-ready-item', 'travel'));
  (one(travel, byAttr('data-action', 'ready-home')).props['onClick'] as () => void)();
  expect(hooks.events).toEqual([[1, { home: { kind: 'home', axes: ['x'] } }]]);
  click(draw(), 'motion-confirm');
  expect(hooks.events.slice(1)).toEqual([[1, null], { op: 'home', axes: ['x'] }]);
  await Promise.resolve();
});

it('shows an override the board kept after Stop job in the Spindle and feed rows (bench 201)', () => {
  const s = snap({ ...snapshot('IDLE_HOMED', 'spindle'), overrides: { standing: { feed: 90, spindle: 110 } } });
  const node = root(panel('IDLE_HOMED', 'spindle', false, { s })());
  expect(text(one(node, byAttr('data-ready-summary', 'spindle')))).toBe('Run turns it on. 12 000, then 18 000 rpm. 110 % override still set.');
  expect(text(one(node, byAttr('data-ready-summary', 'feeds')))).toMatch(/\. 90 % override still set\.$/);
});

it('pins the questions, safety details and refusal dialogs', () => {
  const dialogs = [
    ['past', 'travel'], ['unchecked', 'travel'], ['spindle', 'start'],
    ['plain', { refused: 'The job did not start. check zero.' }], ['plain', { home: { kind: 'home', axes: ['x'] } }],
  ] as const;
  const html = dialogs.map(([flag, modal]) => renderToString(h('div', null, panel('IDLE_UNHOMED', flag, true, { modal })())));
  expect(html.map(value => createHash('sha256').update(value).digest('hex'))).toMatchInlineSnapshot(`
    [
      "1c0ceccd9291b6f144aa73e6ece1cd1710d500d3e8c30163d262df815c9720f5",
      "66661f88ea29baf53e857ee34d0a07d7f99a26239cdfc41e1db2320f561ad1bb",
      "768be40275b8b6433fb28771091fbb58f54234d6664fb7c36c7976bf463dc6b0",
      "32fbe123c7ad68ddf5a970f857f170febfb3ce3272c7328f353e5b41db02f757",
      "86d6541480b376b954d955118079c8d14ffc446a3a895ef0202ee1ed4442b4a6",
    ]
  `);
});

// One digest per base. Include all rendered controls, refusal text, notes and load effects.
it('distinguishes a silent first probe from a latched motion warning in the machine summary', () => {
  const summary = (lastRxAt?: number) => {
    const s = snap({ ...snapshot('IDENTIFYING', 'ORPHANED_MOTION'), identity: null, classification: null,
      live: { pos: {}, mpo: {}, lastRxAt }, probe: { answered: 0, of: 10, banner: 'none', restarts: 0, ...(lastRxAt === undefined ? { silentTimeout: true as const } : { motionReported: true as const }) } });
    const node = panel('IDENTIFYING', 'ORPHANED_MOTION', false, { s })();
    return text(one(root(node), byAttr('data-ready-summary', 'machine')));
  };
  expect(summary()).toBe('The board did not answer the identification questions.');
  expect(summary(0)).toBe('The machine is moving and this page didn’t start it.');
});

it.each(['ready', 'blocked'])('an empty preview does not close a %s job loaded directly in the worker', phase => {
  const s = snap({ ...snapshot('IDLE_UNHOMED', 'no-file'), job: { ...job(), phase } });
  panel('IDLE_UNHOMED', 'no-file', false, { s })();
  for (const effect of hooks.effects) effect();
  expect(hooks.events).not.toContainEqual({ op: 'unload' });
});

it('pins the state × flag × tick matrix', async () => {
  const sums: Record<string, string> = {};
  for (const base of BASE_STATES) {
    const digest = createHash('sha256');
    for (const flag of flags) for (const ticked of [false, true]) {
      const node = panel(base, flag, ticked, { closed: flag === 'no-file' })();
      const html = renderToString(h('div', null, node));
      for (const effect of hooks.effects) effect();
      await Promise.resolve();
      const unloads = hooks.events.filter(event => (event as { op?: string })?.op === 'unload');
      const stale = flag === 'no-file' && (base === 'IDLE_HOMED' || base === 'IDLE_UNHOMED');
      expect(unloads).toEqual(stale ? [{ op: 'unload' }] : []);
      const line = JSON.stringify([base, flag, ticked, html, hooks.notes, hooks.events]);
      digest.update(line);
    }
    sums[base] = digest.digest('hex');
  }
  expect(sums).toMatchInlineSnapshot(`
    {
      "ALARM": "2f26031f1eb10c36334841ac163cd26217e4331e901877e5dc66f9d9306f759b",
      "ARMED": "3c0506bae08b0ff6eb57328e62f2cf4940cf7d201cc81be80d279f81993c9d3f",
      "BARRIER_DRAINING": "082eb2e57616172e6002b5d94431605657cd0dc574ee64f89c710a6f6b8adc9f",
      "BLOCKED": "fa51b16316f6c3ead239db916a3e508363e0bb86ee1cbc165ffe28e7c08f6137",
      "BOOTLOADER_MODE": "5f24bcb9401af0bfbfaba1aa815e1f3af8ee5399a76635488c2c6468978c95a8",
      "CONNECTED_UNKNOWN": "a3d212bc9a5c284079ea40b914f98f485b5762f9929826f2a30e758605f754dd",
      "DONE": "b7afeb3d6bcf390a050244b6e05badb5b4488641189cf264c75b85a0f2c8ccbe",
      "END_HOLDBACK": "c930e9d31e5b4004713345e9780b1388b438457014e1f2bc939e8c9235c8d61e",
      "HELD": "03abda347942750eff1eccc5586c3ba6b808b83a32943dbb0683090ffe7596da",
      "HOLD_REQUESTED": "beb4d70761c5682668273cc2382a90d63bd309593b8ec8a2f98a034913fabb12",
      "HOMING": "c2741179726c26b4fc99ce661d3d8ba292b888da2e2fd3ce286e4376ec3eb0d6",
      "IDENTIFYING": "d2995125760c1985ce81d4d89872cf8a629b430e8906b6e02cbcedf3a0b11579",
      "IDLE_HOMED": "1acf567bafdc5af79957ad6daf84714b3a10ce1ea9d1ba1016b1eac22e47e969",
      "IDLE_UNHOMED": "5c070ba8c9dad849ec368c8aa5825fe66fdbc94e39dd779f80ebcc193e9e55a0",
      "INTERLOCK": "eec0a8707b61368e684fd6bae233ada5f6eabb98430f659c5833fe23894a05fb",
      "JOB_LOADED": "de45e25a24a577250d2c4ab383aafe227e60e41c15c10c521258b4de8159cd18",
      "JOGGING": "347393a3325583123d996fe65703dfd802ad94f45a821e0640353e7f41d70649",
      "NOT_CONNECTED": "670f9a21b5b282fc4ac4077bd6eaed5390b107a6ff400b5286f659cfe4560453",
      "OPENING": "47eebf2e825a0c68f49de9d080e1c996ff6a856c1d7637b989071be4bb421349",
      "PANIC": "5c5891a990c490ba2d52fbd231936e8b9558e5905cc3a6fa8a05e7173a497705",
      "PORT_REQUEST": "69fa191b2ab795c3ae93d4b57fd35fbf3680e6ecee85a80e036a820bad5d6de0",
      "PREAMBLE": "0569aeb975b84b0d747644b275a801805ceca588e05297255e7d5712784c73dc",
      "PREFLIGHT_BLOCKED": "226db46eb67ab925b7680bb4bd4f6714b223d6d728e5b793690e78055fe5e8f7",
      "PREFLIGHT_OK": "5635b6baddab0b4e3f9e5f7e4d76e5c2e573663e4183421e6a9bbab963ae49c3",
      "PROGRAM_PAUSED": "526870913cb99c3faef02b1ea10a2f844f6bc5578831da2f4c1b135bdb7149aa",
      "READING": "e570e36d47562ca879f4074cdda2f9cd0f9118b459253bcd447511d48d9acc7e",
      "RUNNING": "f6bf7a4f1d1d195a8b700cc06d02d430ec8619585d79fa099c381669ae4f8949",
      "SETTINGS_WRITE": "83166eb18e32a3a8b7a800137c7eb03949b8c02229058c75ea1f6b6b4e38c150",
      "SHUTDOWN": "18fe3775fed671aa396281f341680d5f3b9dbb843adaf3972478729939bf635a",
      "STOPPING_JOB": "735e544ee41b1de729e15f3e359f7046b73e047b9b3b0226e36fc99a08c9e1a2",
    }
  `);
});

it('focus checks stay quiet until a failed read or an account fallback', () => {
  const previous = librarySyncView.value, checking = checkingSubject.value;
  onTestFinished(() => { librarySyncView.value = previous; checkingSubject.value = checking; });
  const render = () => renderToString(h('div', null, panel('IDLE_UNHOMED', 'plain', false)()));
  const message = 'Account sync is unavailable.';
  librarySyncView.value = { ...previous, mode: 'account' };
  checkingSubject.value = true;
  expect(render()).not.toContain(message);
  checkingSubject.value = false;
  librarySyncView.value = { ...previous, mode: 'account', readFailed: true };
  expect(render()).toContain(message);
  for (const unavailable of [401, 503] as const) {
    librarySyncView.value = { ...previous, mode: 'local', unavailable };
    expect(render()).toContain(message);
  }
});

it('releases the lock and exits Starting if the message fails', async () => {
  const end = vi.spyOn(screenLock, 'running');
  onTestFinished(() => end.mockRestore());
  const draw = matchingPlan('send-error');
  click(draw(), 'start-job');
  await Promise.resolve();
  await Promise.resolve();
  expect(end).toHaveBeenLastCalledWith(false);
  expect(hooks.values[5]).toBe(false);
  expect(hooks.values[1]).toEqual({ refused: 'The worker could not complete the request.' });
});

it.each(['done', 'stopped'] as const)('releases the previous sentinel before acquiring the next after %s', async phase => {
  const from = snapshot('IDLE_HOMED', 'accepted');
  const s = snap({ ...from, job: { ...from.job!, phase, startedAt: 1, endedAt: 10 } });
  vi.mocked(screenLock.held).mockRestore();
  const events: string[] = [];
  let count = 0;
  vi.stubGlobal('navigator', { wakeLock: { request: async () => {
    const id = ++count;
    events.push('acquire ' + id);
    return Object.assign(new EventTarget(), { released: false, release: async () => { events.push('release ' + id); } });
  } } });
  vi.stubGlobal('document', new EventTarget());
  onTestFinished(() => { hooks.layouts = null; vi.unstubAllGlobals(); });
  await screenLock.arm();
  screenLock.running(true);
  // Simulate the adverse order: the panel queues its passive effect first.
  // Preact commits all layout effects before running any passive effect.
  hooks.layouts = [];
  panel('IDLE_HOMED', 'accepted', false, { s })();
  useJobLock(view(s));
  for (const effect of [...hooks.layouts, ...hooks.effects]) effect();
  await Promise.resolve();
  expect(events).toEqual(['acquire 1', 'release 1', 'acquire 2']);
  expect(screenLock.held()).toBe(true);
});

it('retries a same-file interruption again after a second interruption, never while busy', () => {
  for (const base of ['IDLE_UNHOMED','JOGGING','IDLE_UNHOMED']) {
    const s = snapshot(base, 'refused-load');
    const node = panel(base, 'refused-load', false, { s: { ...s, job: { ...s.job!, retryCheck: true } } })();
    for (const effect of hooks.effects) effect();
    expect(hooks.events.filter(e => !Array.isArray(e))).toHaveLength(base === 'JOGGING' ? 0 : 1);
    expect(one(root(node), byAttr('data-action', 'start-job')).props['disabled']).toBe(true);
  }
});

it.each(['overlay', 'motion', 'busy'])('does not retry the interrupted file during %s', guard => {
  const s = snapshot('IDLE_UNHOMED', guard === 'overlay' ? 'UNKNOWN' : guard);
  panel('IDLE_UNHOMED', 'refused-load', false, { s: { ...s, motion: guard === 'motion' ? {} as never : null,
    job: { ...s.job!, phase: 'blocked', report: null, retryCheck: true } } })();
  for (const effect of hooks.effects) effect();
  expect(hooks.events.filter(e => !Array.isArray(e))).toHaveLength(0);
});

it('allows just three automatic retries until the review finishes, the file reopens or the link changes', () => {
  const s = snapshot('IDLE_UNHOMED', 'refused-load');
  const props = scenario('IDLE_UNHOMED', 'refused-load', s);
  const render = (id: number, epoch = s.epoch, finished = false) => {
    hooks.index = 0;
    hooks.events = [];
    hooks.effects = [];
    props.model.live.value = view({ ...s, epoch, job: finished ? job() : { ...s.job!, id, retryCheck: true } }, true);
    RunPanel(props);
    for (const effect of hooks.effects) effect();
    return hooks.events.filter(e => !Array.isArray(e)).length;
  };
  expect([1,2,3,4,5].map(i => render(i))).toEqual([1,1,1,0,0]);
  expect(render(6, s.epoch + 1)).toBe(1);
  render(6, s.epoch + 1, true);
  expect([7,8,9,10].map(i => render(i, s.epoch + 1))).toEqual([1,1,1,0]);
  props.parts = scenario('IDLE_UNHOMED', 'refused-load').parts;
  expect(render(11, s.epoch + 1)).toBe(1);
});

it.each(['blocked-load', 'refused-load', 'file-error'])('offers manual Check again only for a failed review: %s', flag => {
  const node = panel('IDLE_HOMED', flag, false)();
  const html = renderToString(h('div', null, node));
  if (flag !== 'refused-load') {
    expect(html).not.toContain('Check again');
    return;
  }
  expect(html).toContain('Check again');
  click(node, 'ready-recheck');
  expect(hooks.events).toEqual([{ op: 'load', name: 'part.nc', text: sample, c22: false }]);
});

it('the start confirmation covers the stock where the board’s zero puts it, not the stored corner', async () => {
  activeJobStore.value.value = SEED_JOB;
  onTestFinished(() => { activeJobStore.value.value = null; });
  const facts = vi.spyOn(confirmation, 'startFingerprint');
  onTestFinished(() => facts.mockRestore());
  const s = snapshot('IDLE_HOMED', 'plain');
  const { model, parts } = scenario('IDLE_HOMED', 'plain', s);
  const confirmed = () => {
    hooks.index = 0;
    RunPanel({ model, parts });
    return { stock: facts.mock.lastCall![0].job!.setup.stock.position, print: facts.mock.results.at(-1)!.value as string };
  };
  const typed = confirmed();
  expect(typed.stock).toEqual(SEED_JOB.setup.stock.position);
  await sendWithPlan(model, async () => null, { op: 'setZero', axes: ['x'] });
  model.live.value = view({ ...s, notices: { ...s.notices, change: { kind: 'done', text: '', at: 9, workZero: { x: 10, y: 20, z: -5 } } } });
  const held = confirmed();
  expect(held.stock).toEqual({ x: 10 + SEED_JOB.setup.stock.width / 2, y: typed.stock.y });
  expect(held.print).not.toBe(typed.print);
  expect(activeJobStore.value.value).toBe(SEED_JOB);
});

it.each(['busy','UNKNOWN','motion'])('hides manual Check again during %s', guard => {
  const s = snapshot('IDLE_UNHOMED', guard);
  const node = panel('IDLE_UNHOMED', 'refused-load', false, { s: { ...s, motion: guard === 'motion' ? {} as never : null,
    job: { ...s.job!, phase: 'blocked', report: null } } })();
  expect(renderToString(h('div', null, node))).not.toContain('Check again');
});

it.each(['motion', 'busy', 'STALE', 'NEEDS_REVIEW', 'UNKNOWN', 'ORPHANED_MOTION'] as const)('waits for %s to finish before loading a newly opened file', guard => {
  const s = snapshot('IDLE_HOMED', 'no-job');
  const props = scenario('IDLE_HOMED', 'no-job', s);
  function render(waiting: boolean) {
    hooks.index = 0;
    hooks.events = [];
    hooks.effects = [];
    props.model.live.value = view({ ...s, overlays: waiting && guard !== 'motion' && guard !== 'busy' ? [guard] : [],
      motion: waiting && guard === 'motion' ? {} as never : null,
      rxm: { ...s.rxm, busy: waiting && guard === 'busy' } }, true);
    RunPanel(props);
    for (const effect of hooks.effects) effect();
    return hooks.events.filter(e => !Array.isArray(e));
  }
  expect(render(true)).toEqual([]);
  expect(render(false)).toMatchObject([{ op: 'load' }]);
});
