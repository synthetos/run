import { expect, it } from 'vitest';
import { createSim } from '../src/simHost.ts';
import { FlashableBoard } from '../src/firmware/flashableBoard.ts';
import { simFirmwareImage } from '../src/firmware/simFirmware.ts';

// Captures from bench-201/old-firmware on 2026-12-30. Only an in-memory image.
function oldBoard() {
  const build = { fb: 380.08, fv: 0.96, hv: 8, layout: 38008 };
  return createSim(new FlashableBoard({ flash: simFirmwareImage(build, 0x8000, 38008) }));
}

it('replays run-connect/run-connect-380.08.txt then the independent strict GETs in 380.08/query.jsonl', () => {
  const { host, clock } = oldBoard();
  const line = (s: string) => { host.sendLine(s); clock.advance(80); return host.take(); };
  expect(line('\x1bS')).toEqual(['tinyg [mm] err: Bad number format: \x1bS ']);
  expect(line('{sr:null}')).toEqual(['{"r":{"f":[1,48,10,3271]}}']);
  expect(line('{"sr":null}')[0]).toContain('"momo":0,"stat":1},"f":[1,0,12,9195]}}');
  expect(line('{"fb":null}')).toEqual(['{"r":{"fb":380.08,"f":[1,0,12,2395]}}']);
  expect(line('{"qr":null}')).toEqual(['{"r":{"qr":28,"f":[1,0,12,8911]}}']);
  expect(line('{"x":null}')[0]).toContain('"jm":20000000');
  expect(line('{"1":null}')[0]).toContain('"pm":0');
  clock.advance(6000);
  expect(host.take()).toEqual([]);
});

it('380.08/boot-check.txt and boot-listen.txt: no early application bytes, signature and later banner', () => {
  const { host, clock, device, endpoint } = oldBoard();
  host.sendLine('{"boot":1}');
  clock.advance(15_000);
  expect(device.state).toBe('bootloader');
  expect([...endpoint.transcript.bytesOf('host-read')]).toEqual([123, 255]);
  host.send('\x1bS');
  clock.advance(50);
  expect(new TextDecoder().decode(endpoint.transcript.bytesOf('host-read'))).toContain('XBoot++');
  clock.advance(6300);
  expect(device.state).toBe('app');
  const startup = host.take();
  expect(startup[0]).toContain('"fb":380.08,"fv":0.960');
  expect(startup[1]).toBe('tinyg [mm] ok> ');
  expect(startup[2]).toContain('line:0,posx:0.000');
});
