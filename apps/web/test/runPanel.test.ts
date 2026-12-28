import { createHash } from 'node:crypto';
import { BASE_STATES, OVERLAYS } from '@synthetos/safety';
import { expect, it, vi } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { RunPanel } from '../src/workspace/run/RunPanel.ts';
import { ACTIVE_JOB_PHASES } from '../src/workspace/jobUi.ts';
import type { PreviewParts } from '../src/preview/PreviewPanel.tsx';
import type { LiveActions } from '../src/workspace/model.ts';
import { job, liveModel, snap, view } from './jobFixtures.ts';
import { byAttr, one, root, text } from './tree.ts';

// Control the panel's six state slots and run effects explicitly. Commands go only to the fixture.
const hooks = vi.hoisted(() => ({
  values: [] as unknown[], index: 0, effects: [] as (() => void)[], notes: [] as unknown[], events: [] as unknown[],
}));
vi.mock('preact/hooks', async original => ({
  ...await original<typeof import('preact/hooks')>(),
  useState: () => {
    const index = hooks.index++;
    return [hooks.values[index], (value: unknown) => { hooks.values[index] = value; hooks.events.push([index, value]); }];
  },
  useMemo: (read: () => unknown) => read(),
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void) => hooks.effects.push(effect),
}));
vi.mock('../src/workspace/notes/usePublishNotes.ts', () => ({
  usePublishNotes: (_source: string, notes: unknown[]) => { hooks.notes = notes; },
}));
vi.mock('../src/workspace/dialogs/useDialogDismiss.ts', () => ({ useDialogDismiss: () => ({ ref: { current: null } }) }));

const sample = 'G0 X1\nM30';
const past = { kind: 'outside', text: 'X exceeds travel', line: 2, past: { axis: 'X', reach: 120, limit: 100, unit: 'mm', more: 0 } };
const flags = ['plain', 'no-file', 'no-zero', 'no-job', 'jobs-off', 'motion-off', 'no-actions', 'busy', 'pending', 'loading', 'other-file',
  'blocked', 'blocked-empty', 'spindle', 'mismatch', 'unchecked', 'past', 'unhomed', 'failed', ...OVERLAYS, ...ACTIVE_JOB_PHASES];

function snapshot(base: string, flag: string) {
  const report = { ...job().report!, startsSpindle: flag === 'spindle', speeds: flag === 'spindle' ? [12000, 18000] : [],
    blocked: flag.startsWith('blocked'), blocks: flag === 'blocked' ? [{ line: 2, message: 'Unsupported command.' }] : [],
    travel: { confirm: flag === 'past' ? past : flag === 'unchecked' ? { kind: 'unknown', text: 'No limits', line: null } : null } };
  const phase = ACTIVE_JOB_PHASES.has(flag) || ['loading', 'failed'].includes(flag) ? flag : 'ready';
  return snap({ base, boardModes: { text: 'Absolute, mm' }, overlays: OVERLAYS.filter(o => o === flag),
    live: { ...snap().live, home: flag === 'unhomed' || base === 'IDLE_UNHOMED' ? 0 : 1 },
    rxm: { busy: flag === 'busy' }, reports: { phase: flag === 'pending' ? 'pending' : 'done' },
    values: flag === 'no-zero' ? {} : snap().values,
    job: flag === 'no-job' ? null : { ...job(), report, phase, message: 'Board refused.', hash: flag === 'other-file' ? 'other' : job().hash } });
}

function scenario(base: string, flag: string) {
  const s = snapshot(base, flag);
  const { model } = liveModel(s);
  const v = view(s, flag !== 'jobs-off');
  model.live.value = { ...v, message: { ...v.message!, motion: flag !== 'motion-off' },
    readout: { ...v.readout, settings: { xam: 1, xsn: 0, xsx: 1, xsv: 500, xtn: 0, xtm: 100, xlb: 2 } } };
  const send = async (command: unknown) => { hooks.events.push(command); return 'The job did not start. check the board. Confirm C31 to start.'; };
  model.actions.value = flag === 'no-actions' ? null : { job: send, motion: send } as unknown as LiveActions;
  const result = { text: sample, hash: job().hash, bytes: new TextEncoder().encode(sample), fileLines: 2, sourceLines: [1, 2],
    fileTools: flag === 'mismatch' ? [{ number: 1, diameterMm: 6, type: 'flat', line: 1, text: 'T1' }] : [] };
  const state = flag === 'no-file' ? { status: 'empty', fileName: null } : { status: 'ready', result, fileName: 'part.nc' };
  return { model, parts: { state } as unknown as PreviewParts };
}

function panel(base: string, flag: string, ticked: boolean, modal: unknown = null) {
  hooks.values = [ticked, modal, null, null, 0, flag === 'failed'];
  hooks.events = [];
  const props = scenario(base, flag);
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

it('preserves the delayed refusal, fallback refusal and alarm confirmation order', async () => {
  const failed = panel('IDLE_HOMED', 'failed', true);
  failed();
  for (const effect of hooks.effects) effect();
  expect(text(root(failed()))).toContain('Board refused.');
  expect(text(root(panel('IDLE_HOMED', 'plain', true, { refused: '' })()))).toContain('Run stopped before the first line.');
  const alarm = panel('ALARM', 'plain', false);
  click(alarm(), 'ready-clear-alarm');
  expect(hooks.events).toEqual([[1, 'alarm']]);
  click(alarm(), 'motion-confirm');
  expect(hooks.events).toEqual([[1, 'alarm'], [1, null], { op: 'clearAlarm' }]);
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
    ['past', 'travel'], ['unchecked', 'travel'], ['spindle', 'start'], ['plain', 'alarm'],
    ['plain', { refused: 'The job did not start. check zero.' }], ['plain', { home: { kind: 'home', axes: ['x'] } }],
  ] as const;
  const html = dialogs.map(([flag, modal]) => renderToString(h('div', null, panel('IDLE_UNHOMED', flag, true, modal)())));
  expect(html.map(value => createHash('sha256').update(value).digest('hex'))).toMatchInlineSnapshot(`
    [
      "8630dcd47987bc68ad9ad2a4fa516eb23d01fb8b5a7ef1cc0ea2becca0f208f7",
      "95a63dac54eccf2c564f80623e89c4c9bfdca840849a475860e8e318ed5c18b7",
      "9eac2173840ce321b3c4337bf9ed16da222443d14fd51c41ae286586922b42b4",
      "0e022a12b2d43239b721ee1f9bd15b6743171e1dd2b97c02512f9aed479c2a12",
      "d626093778ddedb431fa66ddd5ad939d8b77a2b7f6a14af4614befc56714fdc0",
      "52fa04a25e09df1599e02cf6ac796d544ff977035d2273295cd6911cf02e2a67",
    ]
  `);
});

// One digest per base. Include all rendered controls, refusal text, notes and load effects.
it('pins the state × flag × tick matrix', async () => {
  const sums: Record<string, string> = {};
  for (const base of BASE_STATES) {
    const digest = createHash('sha256');
    for (const flag of flags) for (const ticked of [false, true]) {
      const node = panel(base, flag, ticked)();
      const html = renderToString(h('div', null, node));
      for (const effect of hooks.effects) effect();
      await Promise.resolve();
      const line = JSON.stringify([base, flag, ticked, html, hooks.notes, hooks.events]);
      digest.update(line);
    }
    sums[base] = digest.digest('hex');
  }
  expect(sums).toMatchInlineSnapshot(`
    {
      "ALARM": "fd16a92fe9ce6f790b9f3c3b1b7737f73ee550dc2c30fbbf3d96ce226861ceeb",
      "ARMED": "4d41f8a5aee3b56a82dcc179468b9ce9432f8f6425463b100b93cac59fda07b4",
      "BARRIER_DRAINING": "fbe57c449e659ee70c44fb2ced45af75c31171663fe1cc3a4823610806bce0f1",
      "BLOCKED": "a0afce48e26578b219976fdf49d928da1713a884cb71949bd3fb74344927548c",
      "BOOTLOADER_MODE": "cd3cea203ddab0be90bc4b0237b4d484f66f6fb4b0447cd090bc25f14979e2ce",
      "CONNECTED_UNKNOWN": "05b490c3a5cf1074d944f5e54cceafeae7cb6564081a9aa8457fe5cadf7aab04",
      "DONE": "ff1f1fd0c90ba561c00dd8ff784ad3d066b9c0f850d76b88d6391fc77bf54eae",
      "END_HOLDBACK": "662cbc5f34327096b23d1ddf74bea802eb14a9f0c5c75b5bb63c70ff2c67fdde",
      "HELD": "26e72893273e37aa70164d7ae700c3252e5af9d2f3421c747b27678ad451e615",
      "HOLD_REQUESTED": "38daa878074f95bd330cbaf8b2ea41d43f1cf9d42528f43c65dc1ebf685fa6d4",
      "HOMING": "d74f51d977ffeeb47c838c2f23f27043f4bedaaa37973079c5bf0bb2ab39555c",
      "IDENTIFYING": "6e28b7dd9365c20aee3674ad023ba228603c58c322b173bb38a59eaaea93ad00",
      "IDLE_HOMED": "0e56adb3ce5bfc77c3a4da9b18e72bf14713e58d8b3500ae9088245f5d8d7aa1",
      "IDLE_UNHOMED": "c55117c1e8d93987417b2ccab3ff15d15e2b6e2d7738b0584acaaab22034f7ac",
      "INTERLOCK": "aa3f7b0a77b2526466598f55f966af4756c8b7e5b5830a86f2b892cb942a98e6",
      "JOB_LOADED": "60f77cfaff267ede5d26b739b36df8ca7911a2676d169efc11c1d4c3cc794131",
      "JOGGING": "ab936431b61705c2886bca4cf2a69a5b6f0b09c7b0ea96c0450e60df7248aeb8",
      "NOT_CONNECTED": "e43cf365c29aba91599a12fc505dea6a9fc703ddf57161682dbe947d00c91b6a",
      "OPENING": "5dfb3edf5aeb54b293125ff093aba0fa18d388ceb59307b882885eb5ac19ab01",
      "PANIC": "6a9a96b312a3827ba6769c20c7553c9218d8123cb1a9a4877542a111707ac353",
      "PORT_REQUEST": "fcfa6e8577da1d14f0a92ab895bade142aed28fa90dd70fa898b104585c1dc0d",
      "PREAMBLE": "39baaff3348c2e8875cb4a6cc32d73d1a64706923c89c88183f1b84ad5265b3e",
      "PREFLIGHT_BLOCKED": "180b3c350ebafbf5fd644bda703766c278bb9f7349fa7bb36a3d6390f516e098",
      "PREFLIGHT_OK": "3ce5ed3da97f21844efe2407c7ab32cb6712e4f12119d4b2186bdb4b7ceff3c5",
      "PROGRAM_PAUSED": "91cd02f198174d4736fd8f05faacc013de3f5061bb7512ce8d8333baa75ed681",
      "READING": "d0cefb9ae8af6848c69b4e3daaa0e421ac939c05efd3766a79c2bf3730c064f8",
      "RUNNING": "fcf2ee7f32d57822604103f39a28df59f03442baef2bb25bd3b02ea94725567e",
      "SETTINGS_WRITE": "94854f58e97745e6716066b1696941652d5d9ff2ad3b47e84d126c32ab081474",
      "SHUTDOWN": "9be80ef7d60d2d995b6f96c14847a362bc77ef06af4d85f5b0b66daeb512affe",
      "STOPPING_JOB": "652b5394750e5be1e7c29c7f594c011a90d42f9efda7b62add367f9dd0113a0d",
    }
  `);
});
