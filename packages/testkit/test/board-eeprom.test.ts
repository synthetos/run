import { expect, it } from 'vitest';
import { FlashableBoard } from '../src/firmware/flashableBoard.ts';

it.each([{}, { xvm: 600, yvm: 500 }, { __layout: 10002, rxm: 0 }])('exposes %j as padded bootloader EEPROM', eeprom => {
  const board = new FlashableBoard({ eeprom });
  const bytes = new TextEncoder().encode(JSON.stringify(eeprom));
  expect(board.eepromBytes.slice(0, bytes.length)).toEqual(bytes);
  expect(board.eepromBytes.slice(bytes.length).every(b => b === 0xff)).toBe(true);
});
