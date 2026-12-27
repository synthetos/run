import { expect } from 'vitest';
import { exceptions, enSim, replies, statuses } from './helpers.ts';

export function ringCapacity(): void {
  const sim = enSim();
  sim.host.sendLine('{"ex":0}');
  for (let i = 0; i < 21; i++) sim.host.sendLine('G4 P1');
  sim.clock.advance(100);
  // 12 headers take the next lines; then the ring fills and overflows.
  sim.host.send('G4 P0.01 (pad pad pad pad pad pad)\n'.repeat(30));
  sim.clock.advance(200);
  expect(sim.device.snapshot().rxCount).toBe(248);
  expect(exceptions(sim.host.lines())).toEqual([]);
  sim.clock.advance(30_000); // the reader reaches the loss when the planner drains (E162)
  expect(exceptions(sim.host.lines()).map((e) => e.st)).toEqual([13]);
}

export function softwareFlowControl(): void {
  const sim = enSim();
  for (let i = 0; i < 21; i++) sim.host.sendLine('G4 P0.2');
  sim.clock.advance(50);
  sim.host.send('G4 P0.2 (comment to fill the ring quickly)\n'.repeat(14));
  sim.clock.advance(100);
  expect(sim.host.flow.map((f) => f.signal)).toEqual(['xoff']);
  expect(sim.device.snapshot().rxCount).toBeGreaterThan(75);
  sim.clock.advance(15_000);
  expect(sim.host.flow.map((f) => f.signal)).toEqual(['xoff', 'xon']);
}

export function linePriority(): void {
  const sim = enSim();
  for (let i = 0; i < 21; i++) sim.host.sendLine('G4 P1');
  sim.clock.advance(100);
  sim.host.take();
  sim.host.sendLine('G1 X1 F600'); // data: waits for planner headroom
  sim.host.sendLine('{"stat":null}'); // control: overtakes it
  sim.clock.advance(50);
  const r = replies(sim.host.take());
  expect(r).toHaveLength(1);
  expect(r[0]?.r).toEqual({ stat: 1 });
  sim.clock.advance(25_000);
  expect(sim.device.snapshot().position[0]).toBe(1);
}

export function lineFooter(): void {
  const sim = enSim();
  for (let i = 0; i < 21; i++) sim.host.sendLine('G4 P1');
  sim.clock.advance(100);
  sim.host.take();
  for (let i = 0; i < 4; i++) sim.host.sendLine('G4 P1');
  sim.host.sendLine('{"stat":null}');
  sim.clock.advance(50);
  const f = replies(sim.host.take())[0]?.f;
  expect(f?.[0]).toBe(3);
  expect(f?.[2]).toBe(7); // 12 headers - 4 lines waiting - this line (PROCESSING)
}

export function characterFooter(): void {
  const sim = enSim();
  sim.host.sendLine('{"rxm":0}');
  sim.clock.advance(20);
  sim.host.take();
  sim.host.send('{"stat":null}\r\n');
  sim.clock.advance(20);
  sim.host.send('{"stat":null}\n');
  sim.clock.advance(20);
  const f = replies(sim.host.take()).map((x) => x.f);
  expect(f[0]).toEqual([2, 0, 14]);
  expect(f[1]).toEqual([2, 0, 15]); // the LF of the CRLF rides on the next reply
}

export function bootBanner(): void {
  const sim = enSim({ start: 'boot', id: 'BENCH-EN' });
  sim.clock.advance(1100);
  expect(sim.host.lines()).toEqual([
    '{"sr":{"fv":0.970,"fb":450.01,"hp":1,"hv":8,"id":"BENCH-EN","msg":"Initializing configs to default settings"}}',
    '{"sr":{"fv":0.970,"fb":450.01,"hp":1,"hv":8,"id":"BENCH-EN","msg":"SYSTEM READY"}}',
  ]);
}

export function transactionId(): void {
  const sim = enSim();
  sim.host.sendLine('{"fb":null,"tid":33}');
  sim.host.sendLine('{"nosuch":null,"tid":17}');
  sim.host.sendLine('{"tid":5,"stat":null}');
  sim.host.sendLine('{"stat":null,"tid":-1}');
  sim.clock.advance(50);
  const r = replies(sim.host.lines());
  expect(r.map((x) => x.line)).toEqual([
    '{"r":{"fb":450.01},"tid":33,"f":[3,0,10]}',
    '{"r":{},"tid":17,"f":[3,100,10]}',
    '{"r":{"stat":1},"tid":5,"f":[3,0,10]}',
    '{"r":{"stat":1},"f":[3,0,10]}',
  ]);
}

export function multiPairReply(): void {
  const sim = enSim();
  sim.host.sendLine('{"fb":null,"fv":null,"hp":null}');
  sim.clock.advance(20);
  expect(replies(sim.host.lines())[0]?.r).toEqual({ fb: 450.01, fv: 0.97, hp: 1 });
}

export function textMode(): void {
  const sim = enSim();
  sim.host.sendLine('$');
  sim.clock.advance(20);
  expect(sim.host.take()).toEqual(['tinyg [mm] ok>']);
  sim.host.sendLine('G21');
  sim.clock.advance(20);
  expect(sim.host.take()).toEqual(['tinyg [mm] ok>']);
  sim.host.sendLine('{"stat":null}');
  sim.host.sendLine('?{"fb":null}');
  sim.clock.advance(20);
  expect(replies(sim.host.take()).map((r) => r.r)).toEqual([{ stat: 1 }, { fb: 450.01 }]);
}

export function overlongLine(): void {
  const sim = enSim();
  sim.host.sendLine(`G1 X1 F600 (${'x'.repeat(260)})`);
  sim.host.sendLine('{"stat":null}');
  sim.clock.advance(100);
  expect(statuses(sim.host.lines())).toEqual([107, 0]);
  expect(sim.device.snapshot().stat).toBe(1);
  expect(sim.device.snapshot().position[0]).toBe(0);
}
