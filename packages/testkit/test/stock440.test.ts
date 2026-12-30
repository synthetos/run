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

// run-connect/run-connect-440.20.txt lines 15–41. Error replies echo the
// missing capability token. An empty r object does not exercise that path.
it('answers the actual v8 Run probes with checksummed stock footers', () => {
  const { host, clock } = tgSim({ start: 'ready', stockBuild: 440.20 });
  const line = (text: string) => { host.sendLine(text); clock.advance(60); return host.take()[0]; };
  expect.soft(line('\x1bS')).toBe('{"r":{},"f":[1,102,3,7581]}');
  expect.soft(line('{sr:null}')).toBe('{"r":{"sr":{"posx":0.000,"posy":0.000,"posz":0.000,"posa":0.000,"feed":0.00,"vel":0.00,"unit":1,"coor":1,"dist":0,"frmo":1,"stat":1}},"f":[1,0,10,1190]}');
  expect.soft(line('{"fb":null}')).toBe('{"r":{"fb":440.20},"f":[1,0,12,1645]}');
  for (const [key, checksum] of Object.entries({ fbs: 4781, spep: 9209, prbp: 6645, fstk: 7207, os: 9978, spph: 949 })) {
    const query = JSON.stringify({ [key]: null });
    expect.soft(line(query)).toBe('{"r":' + query + ',"f":[1,100,' + (query.length + 1) + ',' + checksum + ']}');
  }
});

// The same reset handler at tag 440.21 hardware.c:186. No claim about
// which bytes make it out before reset on an uncaptured board.
it('can enter the 440.21 bootloader without completing the JSON reply', () => {
  let entered = false;
  const s = tgSim({ start: 'ready', onBootRequest: () => { entered = true; } });
  s.host.sendLine('{"boot":1}');
  s.clock.advance(30);
  expect(entered).toBe(true);
  expect([...s.endpoint.transcript.bytesOf('host-read')]).not.toContain(10);
  expect(s.host.take().some(line => line.includes('"boot"'))).toBe(false);
});
