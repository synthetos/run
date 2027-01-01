import { expect, it } from 'vitest';
import { enSim, replies } from './helpers.ts';

const simFor = (fb: number) => enSim({ build: { fb, fv: 0.97, hv: 8, layout: 10003 } });

function ask(sim: ReturnType<typeof simFor>, split: boolean) {
  sim.host.send('{"stat":');
  if (split) sim.clock.advance(20);
  sim.host.send('null}\n');
  sim.clock.advance(30);
  return replies(sim.host.take()).find(r => r.r['stat'] !== undefined)?.f[2];
}

it('450.08 returns the top slot before starting another line, including a split GET', () => {
  expect(ask(simFor(450.07), true)).toBe(10);
  expect(ask(simFor(450.08), true)).toBe(11);
  expect(ask(simFor(450.08), false)).toBe(11);
});

// bench-201/pausecap/r2/test.txt: five G-code lines behind a full planner,
// repeated status GETs, !, then ESC S LF and a query. Control: control.txt.
it.each([450.06, 450.07, 450.08, 450.09])('N117: %s line slots while data waits and across the reconnect probe', fb => {
  const sim = simFor(fb);
  sim.host.sendLine('G91');
  sim.clock.advance(30);
  for (let i = 0; i < 26; i++) {
    sim.host.sendLine('G1 X0.2 F5');
    sim.clock.advance(20);
  }
  sim.host.take();
  const counts = Array.from({ length: 14 }, () => ask(sim, true));
  if (fb < 450.08) expect(counts).toEqual([5,4,3,2,1,0,0,0,0,0,0,0,0,0]);
  else expect(counts).toEqual(Array(14).fill(6));
  sim.host.send('!');
  sim.clock.advance(500);
  expect(ask(sim, true)).toBe(fb < 450.08 ? 0 : 6);
  sim.host.send('\x1bS\n');
  sim.clock.advance(20);
  expect(ask(sim, true)).toBe(fb < 450.08 ? undefined : 5);
  sim.host.send('%');
  // test.txt:117–121: the first GET is sent with the flush, no delay.
  expect(ask(sim, false)).toBe(11);
  expect(ask(sim, true)).toBe(fb < 450.08 ? 10 : 11);
});

it('450.07 control: no slot leak when the planner has no waiting data', () => {
  const sim = simFor(450.07);
  expect(Array.from({ length: 14 }, () => ask(sim, true))).toEqual(Array(14).fill(10));
});
