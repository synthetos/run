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
  const result = { text: sample, hash: job().hash, bytes: new TextEncoder().encode(sample), fileLines: 2, sourceLines: [1, 2],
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

it('pins the questions, safety details and refusal dialogs', () => {
  const dialogs = [
    ['past', 'travel'], ['unchecked', 'travel'], ['spindle', 'start'],
    ['plain', { refused: 'The job did not start. check zero.' }], ['plain', { home: { kind: 'home', axes: ['x'] } }],
  ] as const;
  const html = dialogs.map(([flag, modal]) => renderToString(h('div', null, panel('IDLE_UNHOMED', flag, true, { modal })())));
  expect(html.map(value => createHash('sha256').update(value).digest('hex'))).toMatchInlineSnapshot(`
    [
      "591a509be33fb7a6f6b0aa223465ee89820b6df1fd982f427a6a7ca759f61fa6",
      "a722c21d62bf6a05d8cf15600a6353025b4dbcb21e4eb8d8d906cb670e76e24d",
      "5beb143f401e02c7b503e15c721770d59176d363d90aa5562b65ecb64fe32289",
      "b5c7f4af3b9106593793e48f5af57b2073c3e3b639d7aefd86ad38304bd67d25",
      "0ec78a0560ad8c65dd0ec3c3f0dd4c40db697a29bdbe4ea0a85aa97b4c896044",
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
      "ALARM": "8dc1d1964c60552e66da44b281d5db2385865809634b50ae2e95627787761127",
      "ARMED": "8d903d7f389a5a22b247027e332991aab69fd1c23dddec58e16425734ea1df41",
      "BARRIER_DRAINING": "3db08daf7fe634515097503716b19776d7729ce08769fe6db934e1434e52b2d1",
      "BLOCKED": "c3f98cd02c237f3aa89aab1088eb011ce54a4537a93db76e24a87b5381d5ea4f",
      "BOOTLOADER_MODE": "3a6acced4cdab8cb9352bc7a0d493af7dd16552d226dad82ac0aca7c48e1b90e",
      "CONNECTED_UNKNOWN": "4ef0b509e51937898aafbf6593a26f3fdf2a43e01702a6c0c63be0825d0752df",
      "DONE": "540da503a09d443105719acdb21228e5e9a359782dc01d5276193bd03641b23b",
      "END_HOLDBACK": "0c3b2a45ddb5a215ea056ca739dd93764f6aa97f81842f29f5fc1650a116a6fd",
      "HELD": "24cd4d1550df8772da6922982a318f470a06429e275338f3c3b77607264c5f8e",
      "HOLD_REQUESTED": "a9aab0cd3323f8c925b2e5cf5bd32014afba2da413323fa96d8f7ad9968c805e",
      "HOMING": "88f5ed81f19dfff3726bb69254be70046a02b70cbae510e4ebd58d7592b3411b",
      "IDENTIFYING": "5e34cca06ddb88cb1d07f8b3d311cca1cb7db30886a4c1f9679199dabdec5cbf",
      "IDLE_HOMED": "4d66ef9091079f6f90c36f382b9a77bd88184856ede30df57df672d0a0a73b95",
      "IDLE_UNHOMED": "bd26c98c053bd8947254376d8b1f4accb1c9e72b0087b285a61df4861027e5c2",
      "INTERLOCK": "a7d0a135be6ae00ddb7a72bca7465fefb8be3c955984b45a4ebd9022bf81bd13",
      "JOB_LOADED": "7e74b02bc2decbdfe3e64ea317d254d0222d84015b08dbab27dbdb467eb2d994",
      "JOGGING": "a65d6ea8060989c8e3c88d8d06ff1e2ff71e670b8fa5b6e685773a84abed10c6",
      "NOT_CONNECTED": "7730da9dae2849db615ced202515f19508b04b8c3626ea3ffa5331a13c63a917",
      "OPENING": "e84a46a3c54a1fe4ad5a470e25f0f53eae9c2a733e3ce5dc0c4889e1fb201da1",
      "PANIC": "dcd9db27759c322e63d1c178fe70967aca5a996e0da8306ed4ebbddd13ca2d0c",
      "PORT_REQUEST": "f1964eeeff913e01d6358f2494927bb1cef4c1fe3275df429565c2bd861869ee",
      "PREAMBLE": "f1e1647a634a667599a1d993c0e292169804907f825fb18e9d17d61ee0e904d2",
      "PREFLIGHT_BLOCKED": "24752088316fe4db2f2565e2edafc887a4e25835d68386da0f46197d5b5dcefb",
      "PREFLIGHT_OK": "73ec6ef8c5743c1e549a31ea2cc4bbca7f86c5361c1698c05f53138c614fe1e6",
      "PROGRAM_PAUSED": "6b817a977f5c7932a3dc97e59a5072d72e0dffabd8327af942d185de3b1db052",
      "READING": "08734c91529c17a8aa4b021b0597f92eaca70e5faa645d406d7abc17768e0efb",
      "RUNNING": "9b258be9a4e02a2049e61048d43e0f20e755b7549d8fa3757df31084f08e467f",
      "SETTINGS_WRITE": "46b832234ab62bf63b60ea8171b1daed0631b4fb183c22ec0807b89c0da7e1c9",
      "SHUTDOWN": "e480841848681f7c7ed65a92972d961d6e9af43bb8c2d56b58c9092d3b928931",
      "STOPPING_JOB": "15df8997e2cca2aaebcd564f0d4c4f76f328428e889579a349e73a54d86256fb",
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
