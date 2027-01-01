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
      "ALARM": "2468dd8ea34882ee19fccba51efdaf4e0057db3b5503a12dfe4b3ab834412781",
      "ARMED": "9435538510e6f46fcfe9efe32f39dbba88e1ec8894b57624dcc942049547e1bb",
      "BARRIER_DRAINING": "af734e319008f4f4f0bfbf0de34763a6c8251f6a5e1562fc2c070bec092d2eba",
      "BLOCKED": "50af7ca496be123a0a7dd5bcb7102d6139cf837b536874cffa02ed644fa57b09",
      "BOOTLOADER_MODE": "e13202396a5d95a156d4eb7b8dbb6e47d5eb816c161f4722909a3b2789760377",
      "CONNECTED_UNKNOWN": "10c4c72d6bb5f8962eaeb6f55aacacaca28fdcd32a28ef58e5854a9a7efac937",
      "DONE": "e788c040ab51d41ff830269804e4a467eac80bbc54b9c769c30e2ea24aa56cf8",
      "END_HOLDBACK": "eca10fa1ff621b3fa64cd33177e13b8379edc69e1d7f298cdeb09343f1aa25e8",
      "HELD": "0bf0f699ecf0580830836376f8599d899727b2632a28a8a822213923449d9de1",
      "HOLD_REQUESTED": "b72e1e567163ed2b5f90a5a0465ca2cbc7607b492ee4253f6f3d180d7c66c1df",
      "HOMING": "05638cbd49576d3b6cb366b2fa90b7fd88ffaa3448421b688f23faa18b7e760d",
      "IDENTIFYING": "52677c91ae7c6bdf01d2de73d1b3103dfbbd81b870442ca7a048c7364e81b5ea",
      "IDLE_HOMED": "2827240114c98dbff55fffedd6740d620b134077e442f9ad4aa6f356b6179d4c",
      "IDLE_UNHOMED": "9dd7b055668cfe0aca84bd060cfc522126251bf89333ae29d9f9e7748d6ca926",
      "INTERLOCK": "cd47170ad48ac2fc8c809fa63b6a6f324af200d2a4a8383a3c2cb5b114ae6f7a",
      "JOB_LOADED": "ec8a4298a980a5bdf5c9848550cf774241238a0ca0e87175424adeb17b6ad9df",
      "JOGGING": "498675807142fdcc4b31018b9cd41e3b8103641f29ba34a93358f7bc89eb87c7",
      "NOT_CONNECTED": "670f9a21b5b282fc4ac4077bd6eaed5390b107a6ff400b5286f659cfe4560453",
      "OPENING": "1fccdb8c564358bd8c255b36a01b9d7a91f3b49d2f9d5c2a754814a815f1a434",
      "PANIC": "f022e37b8be9c85d48ffae03e3c2817136a0bc973298638368cb3429ec0f689b",
      "PORT_REQUEST": "8dc688ec26700318a0c8ca078b1f914490b2b15b063534e67f6d37de82dc4360",
      "PREAMBLE": "8eb2d521ac30c83d7200ba9b8b54159dc542d558178b31c1636f5fbbe7f79dfe",
      "PREFLIGHT_BLOCKED": "d41916e22029837b5d43a8f59a77431fb76ba71d6a987b9347af368b634e6721",
      "PREFLIGHT_OK": "11c2116ff480ef6b3d7e99fc175a206e3d303733456f16037493c8c53f7d7140",
      "PROGRAM_PAUSED": "cec767871f1e29a8ed5557d2b77c0d5ebb96ba52967343d4cfc3ed7979babf00",
      "READING": "ae21ae8b1d957fae5caa293c4725573a109d7bf5a93220b69f51b113038622fb",
      "RUNNING": "17428434c68761aac3937b098a44acbe9f629871dcccf6098533edf57fe729a4",
      "SETTINGS_WRITE": "efa7e6aa60d89c9af4b0bcf12ebcabcf8b99781b4efab030ce4f24e04a2aa73b",
      "SHUTDOWN": "254963bc50eec977ae0c364715dbbf15766fdd55754d26415ae406890ae0fee4",
      "STOPPING_JOB": "d50dc7bb69098f1fc133234c29734770cc64fbd22f874bfec0f306604e562f0d",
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
