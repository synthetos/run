import { expect, it } from 'vitest';
import { VirtualClock } from '../src/clock.ts';
import { CHAR } from '../src/firmware/edgeDefinitions.ts';
import { isAlarmed } from '../src/firmware/edgeMachine.ts';
import { queueCommand } from '../src/firmware/edgeMoves.ts';
import { eepromBusy, respond, transmit } from '../src/firmware/edgeOutput.ts';
import { newMotion, newProbe } from '../src/firmware/edgePlanner.ts';
import { bufferByte } from '../src/firmware/edgeReceive.ts';
import type { OutValue } from '../src/firmware/output.ts';
import { jsonSet } from '../src/firmware/edgeSettings.ts';
import { EdgeState } from '../src/firmware/edgeState.ts';

function fixture(early: number) {
  const clock = new VirtualClock();
  const counters = { baudRate: 115200, sideEffects: [], srListWrites: 0, eepromWrites: 0, eepromLostBytes: 0 };
  const board = new EdgeState(
    { eepromWriteMs: 25, eeprom: { xsn: 0, xsx: 0, ex: 1 } },
    counters, { wake() {}, newMotion, newProbe, isAlarmed, queueCommand },
  );
  board.settings.load();
  const sent: string[] = [];
  board.io = {
    clock: {
      now: () => clock.now(),
      clearTimeout: id => clock.clearTimeout(id),
      setTimeout(fn, ms) {
        const delay = ms - early;
        early = 0;
        return clock.setTimeout(fn, delay);
      },
    },
    transmit(bytes) { sent.push(new TextDecoder().decode(bytes)); },
    event() {},
  };
  // Call SET directly so a second persistence can overlap without UART input being discarded.
  function write(key: string) {
    const body: Record<string, OutValue> = {};
    expect(jsonSet(board, key, 3, body)).toBe(0);
    respond(board, 0, body, { tid: undefined });
  }
  return { board, clock, sent, write };
}

const first = '{"r":{"xsn":3},"f":[3,0,12]}\n';
const second = '{"r":{"xsx":3},"f":[3,0,12]}\n';

it.each([0.1, 1, 3])('delivers the complete reply once when the EEPROM timer wakes %s ms early', early => {
  const { board, clock, sent, write } = fixture(early);
  write('xsn');
  clock.advance(24.99);
  expect(eepromBusy(board)).toBe(true);
  expect(sent).toEqual([]);
  clock.advance(0.01);
  expect(eepromBusy(board)).toBe(false);
  expect(sent.join('')).toBe(first);
  clock.advance(100);
  expect(sent.join('')).toBe(first);
});

it('keeps both replies in order until the second write finishes', () => {
  const { board, clock, sent, write } = fixture(0);
  write('xsn');
  clock.advance(10);
  write('xsx');
  expect(board.device.eepromWrites).toBe(2);
  clock.advance(24);
  expect(sent).toEqual([]);
  clock.advance(1);
  expect(sent.join('')).toBe(first + second);
  clock.advance(100);
  expect(sent.join('')).toBe(first + second);
});

it('keeps the EEPROM reply behind earlier bytes until the host sends XON', () => {
  const { board, clock, sent, write } = fixture(1);
  bufferByte(board, CHAR.XOFF, false);
  expect(board.hostXoff).toBe(true);
  transmit(board, [65]);
  write('xsn');
  clock.advance(30);
  expect(sent).toEqual([]);
  bufferByte(board, CHAR.XON, false);
  clock.advance(100);
  expect(sent.join('')).toBe('A' + first);
});
