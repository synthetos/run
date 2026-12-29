import { refreshPosition } from './refreshPosition.ts';
import { expect, it } from 'vitest';
import type { SessionIntent } from '../src/index.ts';
import { confirmFor, writes } from './jobHarness.ts';
import { passTouch, probeHarness, START } from './probeHarness.ts';
import { PORT } from './simTransport.ts';

const jog = { intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 } as const;
const moves: [string, SessionIntent][] = [
  ['Home', { intent: 'home', axes: ['x'] }],
  ['zero XY', { intent: 'goToZero', axes: ['x', 'y'], safeZ: 0 }],
  ['zero Z', { intent: 'goToZero', axes: ['z'], safeZ: 0 }],
  ['step jog', jog],
  ['hold jog', { ...jog, distanceMm: null, owner: 'workspace', holdId: 'one' }],
  ['hold renewal', { intent: 'jog', renew: true, owner: 'workspace', holdId: 'one' }],
  ['typed move', { intent: 'typedMove', line: 'G1 X1 F100' }],
  ['probe start', START],
];

// Park only the check tasks. The virtual port and settings reads run normally.
async function load(probe = false, text = 'G21 G90\nG1 X1 F100\n') {
  const h = await probeHarness({ eeprom: { xsx: 1, xsv: 600, xtm: 50 } });
  const s = h.session;
  s.read(['x', 'y', 'z', 'a']);
  await h.run(1000);
  if (probe) await passTouch(h);
  const tasks: Array<() => void> = [];
  Object.assign(h.clock, { postTask(task: () => void) { tasks.push(task); } });
  const from = writes(h).length;
  expect(s.loadJob({ name: 'test.nc', text })).toEqual({ allowed: true });
  expect(s.state.job?.phase).toBe('loading');
  expect(s.state.job?.check).toBeUndefined();
  async function check() {
    await h.run(500);
    expect(s.state.job?.check).toBeDefined();
    expect(tasks).toHaveLength(1);
  }
  async function finish() {
    while (tasks.length) tasks.shift()!();
    await h.run(500);
  }
  return { h, s, from, check, finish };
}

for (const stage of ['prep', 'check']) {
  it(`cannot Start or Resume a partial plan during ${stage}`, async () => {
    const { h, s, from, check, finish } = await load();
    if (stage === 'check') await check();
    expect(s.startJob([], confirmFor(h))).toMatchObject({ allowed: false });
    expect(await s.resumeChecked({ intent: 'resume' })).toMatchObject({ allowed: false });
    if (stage === 'prep') await check();
    await finish();
    expect(writes(h).slice(from).filter(line => !line.includes('null'))).toEqual([]);
  });

  it(`keeps spindle output available during ${stage}`, async () => {
    const { h, s, from, check, finish } = await load();
    if (stage === 'check') await check();
    expect(s.request({ intent: 'spindleOn', output: 'spindle', direction: 'cw', rpm: 10000 })).toEqual({ allowed: true });
    if (stage === 'prep') await check();
    await finish();
    expect(writes(h).slice(from).join('')).toContain('M3 S10000');
    expect(s.state.job?.phase).toBe('ready');
  });

  it.each(moves)(`refuses %s during ${stage} without queuing it`, async (_, move) => {
    const { h, s, from, check, finish } = await load(move === START);
    if (stage === 'check') await check();
    const before = s.state;
    expect(s.request(move)).toMatchObject({
      allowed: false,
      // The worker forwards only reason as the motion reply message.
      reason: 'Run is checking the file. Wait for the check to finish, then try again.',
    });
    expect(s.state.queue).toEqual(before.queue);
    expect(s.state.motion).toBeNull();
    if (stage === 'prep') await check();
    await finish();
    expect(s.state.job?.phase).toBe('ready');
    expect(writes(h).slice(from).filter(line => !line.includes('null'))).toEqual([]);
  });

  const controls: SessionIntent[] = [
    { intent: 'feedhold', release: true },
    { intent: 'feedhold' },
    { intent: 'stopJob' },
    { intent: 'spindleOffNow', outputs: 'spindle' },
    { intent: 'probeZClose', step: 'cancel' },
  ];
  it.each(controls)(`keeps %j available during ${stage}`, async control => {
    const { s, check } = await load(control.intent === 'probeZClose');
    if (stage === 'check') await check();
    expect(s.request(control)).toEqual({ allowed: true });
  });
}

it.each([['ready', 'G1 X1 F100'], ['blocked', 'G38.2 Z-1 F10']])('allows a fresh jog once %s', async (phase, text) => {
  const { h, s, check, finish } = await load(false, text);
  await check();
  await finish();
  expect(s.state.job?.phase).toBe(phase);
  await refreshPosition(h);
  expect(s.request(jog)).toEqual({ allowed: true });
});

it.each(['feedhold', 'stopJob', 'disconnect'] as const)('releases the check guard after %s', async intent => {
  const { h, s, check, finish } = await load();
  await check();
  if (intent === 'disconnect') {
    const closed = s.disconnect();
    await h.run(500);
    expect(await closed).toEqual({ allowed: true });
    void s.connect(PORT);
    await h.run(3000);
    s.read(['x', 'y', 'z', 'a']);
  } else {
    expect(s.request(intent === 'feedhold' ? { intent: 'feedhold' } : { intent: 'stopJob' })).toEqual({ allowed: true });
  }
  await finish();
  expect(s.state.job?.phase).not.toBe('loading');
  await refreshPosition(h);
  expect(s.request(jog)).toEqual({ allowed: true });
});
