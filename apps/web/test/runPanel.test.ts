import { motorHelp, zeroRemedy } from '../src/workspace/run/motorHelp.ts';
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
import { withJobTools, job, liveModel, snap, view } from './jobFixtures.ts';
import { all, byAttr, one, root, text } from './tree.ts';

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

it('loads once before starting, asks travel and C30 as one question and sends exactly one confirmed start before a refusal', async () => {
  panel('IDLE_HOMED', 'no-job', false)();
  for (const effect of hooks.effects) effect();
  await Promise.resolve();
  expect(hooks.events[0]).toEqual({ op: 'load', name: 'part.nc', text: sample, c22: false });
  const draw = panel('IDLE_UNHOMED', 'past', true);
  click(draw(), 'start-job');
  expect(hooks.events).toEqual([[1, 'start']]);
  const asked = root(draw());
  const texts = (attr: string) => [...new Set(all(asked, byAttr(attr)).map(e => e.props[attr]))];
  expect(texts('data-safety')).toEqual(['C41', 'C30']);
  expect(texts('data-full')).toEqual(['C41', 'C31']);
  expect(all(asked, byAttr('data-details'))).toHaveLength(1);
  expect(all(asked, byAttr('data-action', 'motion-confirm'))).toEqual([]);
  // The tick was given before the press; the question does not ask it a second time.
  expect(all(asked, byAttr('data-job', 'confirm-start-box'))).toHaveLength(1);
  click(draw(), 'travel-start');
  await Promise.resolve();
  expect(hooks.events.slice(1)).toEqual([[1, null], [2, { travel: past.text }], [5, true],
    { op: 'start', breakpoints: [], confirm: { unhomed: true, workZero: true, spindle: true, travel: past.text } },
    [2, null], [5, false], [1, { refused: 'The job did not start. check the board. Confirm C31 to start.' }]]);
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
    ['past', 'start'], ['unchecked', 'start'], ['spindle', 'start'],
    ['plain', { refused: 'The job did not start. check zero.' }], ['plain', { home: { kind: 'home', axes: ['x'] } }],
  ] as const;
  const html = dialogs.map(([flag, modal]) => renderToString(h('div', null, panel('IDLE_UNHOMED', flag, true, { modal })())));
  expect(html.map(value => createHash('sha256').update(value).digest('hex'))).toMatchInlineSnapshot(`
    [
      "7ddcbcf3de2bbdf83896912dd6b636ae4ea6ab4e754dd0ee3eab813351e442cf",
      "2fc97b234833ef4d8bbe9bd63d955881bc2a9d14c0ca0f0c9b8e969d40d97e54",
      "e32f230902af18e2b7576b0a6f3ec1cc1c1fafb9ac44fdc0e9a68f1f191fb134",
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
  withJobTools();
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
      "ALARM": "df3d44e8888712142a0c0e26ffbd584863f44a12cc69d877189d1b9bcf5da241",
      "ARMED": "2d4074a751c2157c1497050f24bcdce0badffcff44c92f337e78a54148597edc",
      "BARRIER_DRAINING": "4ecf2edbcd3e0a46c60072079da00a2a6416996ab4aebc37e908b2f46c0ee912",
      "BLOCKED": "5f25d21b790ecd7e9b9058e4688a0b9958a577ab7096baff6d2123002427f96c",
      "BOOTLOADER_MODE": "b4db018e5b984faee9f69f8826a705f76efd582cf762384950b488c0af4404f2",
      "CONNECTED_UNKNOWN": "501abcd4d24bb9d13c41bb2c84dbd8ddb4a63206edb256c12befc59c70089ad2",
      "DONE": "e672a676798f55ec967ca32cbdb9a44622f1d8202275482f830a40c5711fa541",
      "END_HOLDBACK": "f510d55b476a646326bb3f0564832cd72a59da7138e816e3373cb528ef0ee4b7",
      "HELD": "5cd0b820f53eb784f25f025558f4602de3b772183d82bbb656449d9c768f9206",
      "HOLD_REQUESTED": "15a4a7d7a346234b0323b0c67399ff49ff3b62bff6774f876e276d73c7a254a6",
      "HOMING": "f3619f35e8215a156e3aeae285ff2a514c3df129834a7a1d87e382428095969e",
      "IDENTIFYING": "7410502bdf45923eaccfd97483b6754a4ae91d475f220d9cadfef02ab2b936b8",
      "IDLE_HOMED": "3d4f7e6c0a0498ce683f21e01ada7a4d93bd1cd587e7234152fa145034612571",
      "IDLE_UNHOMED": "862b334cf5300625659b4e13893d15ad65f40ef9a8fe6c58565f7a029fd1c9a0",
      "INTERLOCK": "b1a271844c46451025e20b323a7c289a0e54b348ceb5c435ab17756410fd8584",
      "JOB_LOADED": "41a401a628693a362b0ba1ee0e610c78bf9e1ca8da63ad6c9a38c34d80e344a3",
      "JOGGING": "186711b6dc5812eb58f997fc08391d5b5e173b0b83ac4d647c071ff31413611e",
      "NOT_CONNECTED": "328f6441b3332aa69d96d44e87f81f989f5f4084fe3fe4cac37570674f59796e",
      "OPENING": "47b8f986ce977483e7727fc435ba83ecd93e94895bcf2c1f60da79b8133ae28d",
      "PANIC": "ddf8db7adbca5ceebe1270f01e9044fff78cddfeae014d77812f7015077790fa",
      "PORT_REQUEST": "d974e9402f359fe289ef2daba95f19466b8ff9853dad4b59c392e7bf55240343",
      "PREAMBLE": "627a4fbd96cae1b277ce2579ba41aca91e435464463813e944f7bf463c83c241",
      "PREFLIGHT_BLOCKED": "5516589fa9575fb28c5c9416d97c68a1369fe0067654c37166836e3e53a75773",
      "PREFLIGHT_OK": "6e8e57881b4e85cf62860c6c8a0f91699109c99133ab37cc7f7e22c01b20545c",
      "PROGRAM_PAUSED": "57b5e02ed6fee9fd006f9d65bd3253ac45526f025739f68addb228ae40aa95ce",
      "READING": "a15c38b296d8dcd8bfbb114f102aae628d10f1af5d4ab43ad802b595c759120b",
      "RUNNING": "65799b1732ae6394ec9d73bdda3aee222278b27216124311b894adf25a21f87e",
      "SETTINGS_WRITE": "ee53ffb02ed577537eb6835bf32ee538ad615984901a44dfe3a585b2da2ea488",
      "SHUTDOWN": "bed0079161300ef2f861a0ed6ae8a4125b088debfa59ffe77ff42603b7a93e6e",
      "STOPPING_JOB": "9252dd2466f6e9e59ff23a62fbeb07d78b6c157f402b0981f0b8c0820224505a",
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

it('replaces the Board modes pass with the current worker reasons, once each, even when ticked', () => {
  const x = { axis: 'x' as const, needsZero: true, remedy: 'Use Home or Set machine zero.', cause: 'X is inhibited (xam=2) and it reads 5.', until: 'Motion stays blocked until X reads 0.' };
  const a = { axis: 'a' as const, needsZero: false, remedy: 'Type G28.3 A0 in the Terminal.', cause: 'The motor of A may not be where its position says.', until: 'Motion stays blocked until A is re-homed or its position is set.' };
  const s = snapshot('IDLE_HOMED', 'plain');
  for (const reasons of [[x, a], [a], []]) {
    const state = { ...s, positionCount: { ...s.positionCount, inhibitedReasons: reasons } };
    const node = root(panel('IDLE_HOMED', 'plain', true, { s: state })());
    expect(one(node, byAttr('data-ready-item', 'modes')).props['data-mark']).toBe(reasons.length ? 'blocked' : 'done');
    expect(!!one(node, byAttr('data-action', 'start-job')).props['disabled']).toBe(reasons.length > 0);
    if (reasons.length) {
      const visible = text(one(node, byAttr('data-ready-summary', 'modes')));
      expect(visible).toContain('Type G28.3 A0 in the Terminal.');
      if (reasons.includes(x)) expect(visible).toContain('X must read 0.');
      expect(visible).not.toContain(a.cause);
    }
    for (const reason of [x, a]) {
      for (const sentence of [reason.cause, reason.until]) expect(text(node).split(sentence).length - 1).toBe(reasons.includes(reason) ? 1 : 0);
    }
  }
});

it('keeps an unrelated file refusal alongside a blocked motor', () => {
  const s = snapshot('IDLE_HOMED', 'blocked');
  const reason = { axis: 'x' as const, needsZero: true, remedy: 'Use Home or Set machine zero.', cause: 'X is inhibited (xam=2) and it reads 5.', until: 'Motion stays blocked until X reads 0.' };
  const state = { ...s, positionCount: { ...s.positionCount, inhibitedReasons: [reason] } };
  const node = root(panel('IDLE_HOMED', 'blocked', false, { s: state })());
  expect(text(node)).toContain('Line 2: unsupported command');
  expect(text(node)).toContain(reason.cause);
  const refused = snapshot('IDLE_HOMED', 'refused-load');
  const failed = root(panel('IDLE_HOMED', 'refused-load', false, { s: { ...refused, positionCount: state.positionCount } })());
  expect(text(failed)).toContain('Board refused');
  expect(text(failed)).toContain('X must read 0.');
});

it('keeps a different file finding beside the axis refusal in either order', () => {
  const s = snapshot('IDLE_HOMED', 'blocked');
  const reason = { axis: 'x' as const, needsZero: true, remedy: 'Use Home or Set machine zero.', cause: 'X is inhibited (xam=2) and it reads 5.', until: 'Motion stays blocked until X reads 0.' };
  const motor = { line: 2, message: 'Controller finding', rule: 'inhibited-axis' as const };
  const other = { line: 9, message: 'Unsupported command.', rule: 'first-character' as const };
  for (const blocks of [[motor, other], [other, motor]]) {
    const report = { ...s.job!.report!, blocks, counts: { ...s.job!.report!.counts, block: 2 } };
    const state = { ...s, job: { ...s.job!, report }, positionCount: { ...s.positionCount, inhibitedReasons: [reason] } };
    const node = root(panel('IDLE_HOMED', 'blocked', false, { s: state })());
    expect(text(node)).toContain('Line 9: unsupported command');
    expect(text(node).split(reason.cause)).toHaveLength(2);
    expect(text(node)).not.toContain(motor.message);
    expect(text(one(node, byAttr('data-ready-summary', 'file')))).toBe('Line 2: X must read 0. +1 other problem');
    expect(text(node).indexOf('Line 2: X is inhibited')).toBeGreaterThan(-1);
    expect(text(node).indexOf(reason.until)).toBeLessThan(text(node).indexOf('Line 9:'));
    expect(text(one(node, byAttr('data-ready-item', 'file')))).toContain(reason.cause);
  }
});

it('defers only feed findings after an inhibited line until the file is rechecked', () => {
  const s = snapshot('IDLE_HOMED', 'blocked');
  const reason = { axis: 'x' as const, needsZero: true, remedy: 'Use Home or Set machine zero.', cause: 'X is inhibited.', until: 'Motion stays blocked until X reads 0.' };
  const motor = { line: 2, message: reason.cause, rule: 'inhibited-axis' as const };
  for (const line of [3, 2, 1]) {
    const feed = { line, message: 'a feed move needs a feed rate', rule: 'feed-not-set' as const };
    const blocks = line < motor.line ? [feed, motor] : [motor, feed];
    const report = { ...s.job!.report!, blocks, counts: { ...s.job!.report!.counts, block: 2 } };
    const state = { ...s, job: { ...s.job!, report }, positionCount: { ...s.positionCount, inhibitedReasons: [reason] } };
    const node = root(panel('IDLE_HOMED', 'blocked', false, { s: state })());
    const file = text(one(node, byAttr('data-ready-item', 'file')));
    expect(file.includes(feed.message)).toBe(line <= motor.line);
    expect(file.includes('+1 other problem')).toBe(line <= motor.line);
    expect(file).toContain('Set machine zero.');
  }
});

it('offers Home only for a fully configured group and keeps the worker’s rotary remedy', () => {
  const reasons = (['x', 'y'] as const).map(axis => ({ axis, needsZero: false, cause: '', until: '', remedy: '' }));
  expect(motorHelp(reasons, ['x', 'y'])).toBe('Home X and Y, or set their position.');
  expect(motorHelp(reasons, ['x'])).toBe('Set the position of X and Y.');
  expect(motorHelp(reasons.map(r => ({ ...r, needsZero: true })), ['x', 'y'])).toBe('X and Y must read 0.');
  const zero = reasons.map(r => ({ ...r, needsZero: true, remedy: 'Use Home or Set machine zero.' }));
  expect(zeroRemedy(zero, ['x', 'y'])).toEqual(['Use Home or Set machine zero.']);
  expect(zeroRemedy(zero, ['x'])).toEqual(['Set machine zero.']);
  expect(zeroRemedy(reasons, ['x', 'y'])).toEqual([]);
  const a = { axis: 'a' as const, needsZero: true, cause: '', until: '', remedy: 'Type G28.3 A0 in the Terminal.' };
  expect(motorHelp([a], ['a'])).toBe('A must read 0. Type G28.3 A0 in the Terminal.');
});
