// v8 bench 2026-12-30, 440.20/query.jsonl and 440.20/boot-check.txt.
import { expect, it } from 'vitest';
import { get, tgSim } from './helpers.ts';

it('returns the motor, travel, homing, PWM and offset values captured from a stock 440.20 v8', () => {
  const s = tgSim({ start: 'ready', stockBuild: 440.20 });
  expect(get(s, 'x')).toMatchObject({ jm: 20, jh: 40, jd: 0.05, lb: 5 });
  expect(get(s, 'z')).toMatchObject({ sv: 400, sn: 0, sx: 1 });
  expect(get(s, 'a')).toMatchObject({ am: 3, vm: 230400, jh: 11520 });
  expect(get(s, '1')).toMatchObject({ tr: 1.25, pm: 2 });
  expect(get(s, 'p1')).toMatchObject({ cpl: 0.125, cph: 0.2 });
  expect(get(s, 'g55')).toMatchObject({ x: 75, y: 75 });
});

it('resets mid-reply on software boot as on the captured v8, with no successful JSON answer', () => {
  let entered = false;
  const s = tgSim({ start: 'ready', stockBuild: 440.20, onBootRequest: () => { entered = true; } });
  s.host.sendLine('{"boot":1}');
  s.clock.advance(30);
  expect(entered).toBe(true);
  expect([...s.endpoint.transcript.bytesOf('host-read')].slice(0, 2)).toEqual([0x7b, 0xff]);
  expect(s.host.take().some(line => line.includes('"boot"'))).toBe(false);
});
