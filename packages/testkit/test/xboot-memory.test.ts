import { expect, it } from 'vitest';
import { drive, rig } from './xbootRig.ts';

it.each([
  { label: 'EEPROM', memory: 0x45, next: 4, expected: [0x12, 0x34, 0x56, 0x78] },
  { label: 'flash', memory: 0x46, next: 2, expected: [0x12, 0x34, 0x56, 0x78] },
  { label: 'user signature', memory: 0x55, next: 2, expected: [0xff, 0xff, 0xff, 0xff] },
])('simulated xboot block loads and reads advance the $label address', async ({ memory, next, expected }) => {
  const { clock, client, endpoint, link, board } = rig({ start: 'bootloader' });
  await drive(clock, client.enter(2000));
  async function exchange(frame: number[], size: number) {
    endpoint.hostWrite(Uint8Array.from(frame));
    return [...await drive(clock, link.read(size, 500))];
  }
  expect(await exchange([0x42, 0, 4, memory, 0x12, 0x34, 0x56, 0x78], 1)).toEqual([0x0d]);
  expect(board.xboot.address).toBe(next);
  expect(await exchange([0x41, 0, 0], 1)).toEqual([0x0d]);
  expect(await exchange([0x67, 0, 4, memory], 4)).toEqual(expected);
  expect(board.xboot.address).toBe(next);
});
