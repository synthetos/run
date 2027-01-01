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
  useRef: (initial: unknown) => typeof initial === 'boolean' ? { current: initial } : hooks.lock,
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
      "36079599afad136467586c71f09d426294a84ed39367bd41ceddee9a6c70a47e",
      "f81ca8bfa7016c784156b114c6bbd4d9f27e7180d424fc65acb4dc6395e798ba",
      "c17ed2dbf2d98982a8c1589b371a3fe1e472186a69f2ea225098da1fcf51bbe6",
      "f534fd85082036b982d1847af9d60087d8e4f897424fd880de1a24f8da721266",
      "8fe628d44528d8bdf15c2aad1fecc2a2d201738360acc5b9008e68cc565a4ed8",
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
      "ALARM": "674b1f3000432283065dc4c9b24b67c857e81dc09dcef3195ff48b4ff48e84bb",
      "ARMED": "3704b84c3fd27ef9c2efa6c9d946f75a9e49ce8147ea9d55fef03a3ac17344a4",
      "BARRIER_DRAINING": "6267b9e0919dfdf7d45531ee7bd29bc04136c155acd0d939c91695c1fdd7f13f",
      "BLOCKED": "afdda894b3201557d478073059416ec623852c28b35be218aaf7f63c575057c7",
      "BOOTLOADER_MODE": "5cc08cf8d969d1f78bc14c96edf3055c92bb69765f3c67105695bf7ad478f67f",
      "CONNECTED_UNKNOWN": "a4ba640a50a71c3bf984652ecaa19a857feb8203d0c66a5cc509b1af1c442c31",
      "DONE": "9518040aaa0ef2f6f29282a951f3bbc1400d4a9b84310b8153a5fb3b24aeedac",
      "END_HOLDBACK": "754c9eec30cbbff820bb3e23382d4a08a0db41905f3575b5eeb954bef6c926c6",
      "HELD": "96470452fc9cef3da6480c586bc08c00cca8a8e4166de829319c5756ee58997c",
      "HOLD_REQUESTED": "bcd880d566373ece6c0c956c3df9da931e5821a848a0c443f2a7e493f9befaea",
      "HOMING": "32c61248ab717ccfbd4b669564e55e9bb4a65fa45c9e82ed7b4cc011ef60537f",
      "IDENTIFYING": "3b39b8486f9c87995a2f3257fe2efd6c6ecd27eb29005012b17802ebfbc528ee",
      "IDLE_HOMED": "c7582e306ce21e0d09cf73efb72c8e6748f885370fc72f38346150e2aba43ec6",
      "IDLE_UNHOMED": "9288e1a987a7dc3a3b85d0fdde3814278e0f4c8c97d7f418925e3f0ff7b616e2",
      "INTERLOCK": "a24cbf8221a26d94eafecc2ff0310b999482025980447daa615d1f71329579b4",
      "JOB_LOADED": "4a89887f4acca61e458584eea2e3c629e8b34eea3c8c2f57905b2f5d3f655ec0",
      "JOGGING": "2a9bf20fd1f60a745b71c0665a2afd94494462d6a2e208bf241a0f255db38d8b",
      "NOT_CONNECTED": "328f6441b3332aa69d96d44e87f81f989f5f4084fe3fe4cac37570674f59796e",
      "OPENING": "fccf380b37bed192f87c64144fcb274ae08db217bf2b447bc230c09bf3731ba0",
      "PANIC": "3cd0e8d69cbd060c03c0fc80b005028405357fd9ddac912a211e29ac010a00d8",
      "PORT_REQUEST": "50844b1c42c73fa0dc591f545afbb37309a4ca935f36125f8baab1e5245168a8",
      "PREAMBLE": "f6eb3dce063502de16cc11abeacfc612cbb7d9c2d72ccace4f2873bc3cf19375",
      "PREFLIGHT_BLOCKED": "ce2d66346dc55f7d3b15edb49dbb198187479d2ae51fbbfb6694dab14d762580",
      "PREFLIGHT_OK": "a0ec552b8b1b43f887ce9d1229354eccce181506c4973aef42501b9bfd8ef742",
      "PROGRAM_PAUSED": "ade486f7aa60a1975616ce8f883e94be7bf63e2e5fe5d950338b68d94c4f9a21",
      "READING": "97c1ba48a1edb0db5bee8395869889c535d1dec45941ddc010f205e25c095b76",
      "RUNNING": "2c6272537661354ecccdec206fdccc94f08271ec30018f9015f925c075fcbc95",
      "SETTINGS_WRITE": "778d7c6b4bab78b7672c904995176bb1a1e02db3a2c1f65303005984dfbc956b",
      "SHUTDOWN": "24c010a62acd638cc0014e5eca497669a5247dba8b965db15d155385296307c8",
      "STOPPING_JOB": "0e2a40f7be9b3e025dd13ff77b783b1549ff84edfd463ac21fdf314be8f68899",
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
