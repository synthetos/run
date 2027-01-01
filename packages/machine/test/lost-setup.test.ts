import { it, expect } from 'vitest';
import { boardIn, expectIdle, gcode, loseOne } from './droppedPressHarness.ts';
import { runUntil, writes } from './jobHarness.ts';

const step = { intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 } as const;

it.each(['pause','stop'])('%s during an unanswered G21 still owns the stop', async action => {
  const h = await boardIn('');
  const lost = loseOne(h, l => l === 'G21');
  expect(h.session.request(step).allowed).toBe(true);
  expect(await runUntil(h, () => lost.lost, 3000, 1)).toBe(true);
  const before = writes(h).length;
  expect((action === 'stop' ? h.session.stopJob() : h.session.request({ intent: 'feedhold' })).allowed).toBe(true);
  await h.run(9000);
  const lines = writes(h).slice(before);
  expect(lines[0]).toBe('!');
  expect(gcode(h)).toEqual(action === 'stop' ? ['G21','M5','M9','G90'] : ['G21','G90']);
  // No travel began. §4.4 step 4 needs no flush at rest with an empty planner.
  expect(lines).not.toContain('%');
  expect(h.session.state.notices.motion?.kind).not.toBe('refused');
  expect(h.session.state.motion).toBeNull();
});

it.each([['G20','G21'],['G91','G90 G21']] as const)('after losing setup in %s the next jog reads both modes', async (modes,line) => {
  const h = await boardIn(modes);
  const lost = loseOne(h, l => l === line);
  expect(h.session.request(line === 'G21' ? step : {intent:'goToZero',axes:['x'],safeZ:5}).allowed).toBe(true);
  await h.run(10000);
  expect(lost.lost).toBe(true);
  expectIdle(h);
  const before = writes(h).length;
  expect(h.session.request(step).allowed).toBe(true);
  await h.run(5000);
  const lines = writes(h).slice(before);
  const open = lines.indexOf('G21');
  expect(open).toBeGreaterThan(0);
  expect(lines.slice(0,open)).toEqual(expect.arrayContaining(['{"unit":null}','{"dist":null}']));
  expect(gcode(h,before)).toEqual(['G21',expect.stringContaining('G91 G1'),modes==='G20'?'G90 G20':'G90']);
  expectIdle(h);
});

it.each(['Pause','release'])('%s while a held jog waits for G21 leaves no travel behind', async action => {
  const h = await boardIn('G20');
  const lost = loseOne(h, line => line === 'G21');
  const hold = { ...step, distanceMm: null, owner: 'workspace', holdId: 'setup' } as const;
  expect(h.session.request(hold).allowed).toBe(true);
  expect(await runUntil(h, () => lost.lost, 3000, 1)).toBe(true);
  expect(h.session.request(action === 'release' ? { intent: 'feedhold', release: true } : { intent: 'feedhold' }).allowed).toBe(true);
  await h.run(9000);
  expectIdle(h);
  expect(gcode(h)).toEqual(['G21','G90 G20']);
  expect(h.session.state.notices.motion?.kind).not.toBe('done');
  const from = writes(h).length;
  expect(h.session.request(step).allowed).toBe(true);
  await h.run(5000);
  const lines = writes(h).slice(from);
  expect(lines.slice(0,lines.indexOf('G21'))).toEqual(expect.arrayContaining(['{"unit":null}','{"dist":null}']));
  expectIdle(h);
});
