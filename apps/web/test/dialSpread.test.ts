import { expect, it } from 'vitest';
import { dialRows, dialText, editedRows, evenSpread, withMachineAnswer, withPositions } from '../src/workspace/views/analyze/dialSpread.ts';

const range = { spindle: 'dial-router', minRpm: '10000', maxRpm: '30000' };
const even = '1=10000,2=14000,3=18000,4=22000,5=26000,6=30000';

it('fills six even positions as soon as both ends are known, in the saved format', () => {
  const low = withMachineAnswer({ spindle: 'dial-router' }, 'minRpm', '10000');
  expect(low['dial']).toBeUndefined();
  expect(withMachineAnswer(low, 'maxRpm', '30000')).toEqual({ ...range, dial: even });
  expect(withMachineAnswer({ minRpm: '10000', maxRpm: '30000' }, 'spindle', 'dial-router')['dial']).toBe(even);
  expect(withMachineAnswer({ minRpm: '10000', maxRpm: '30000' }, 'spindle', 'vfd')['dial']).toBeUndefined();
});

it('spreads again when an end changes, but keeps a speed the user typed', () => {
  expect(withMachineAnswer({ ...range, dial: even }, 'maxRpm', '35000')['dial'])
    .toBe('1=10000,2=15000,3=20000,4=25000,5=30000,6=35000');
  const typed = even.replace('3=18000', '3=17000');
  expect(withMachineAnswer({ ...range, dial: typed }, 'maxRpm', '35000')['dial'])
    .toBe('1=10000,2=15000,3=17000,4=25000,5=30000,6=35000');
});

it('recovers an untouched table after the range was briefly the wrong way round', () => {
  const crossed = withMachineAnswer({ ...range, dial: even }, 'minRpm', '40000');
  expect(crossed['dial']).toBe(even);
  expect(withMachineAnswer(crossed, 'maxRpm', '50000')['dial'])
    .toBe('1=40000,2=42000,3=44000,4=46000,5=48000,6=50000');
});

it('leaves other answers and the saved dial alone', () => {
  const fields = { ...range, dial: 'A=11000,B=29000' };
  expect(withMachineAnswer(fields, 'powerKw', '1.2')).toEqual({ ...fields, powerKw: '1.2' });
});

it('changes the number of positions, keeping letters and typed speeds', () => {
  expect(withPositions({ ...range, dial: even }, 3)).toBe('1=10000,2=20000,3=30000');
  expect(withPositions({ ...range, dial: '1=10000,2=18500,3=30000' }, 5)).toBe('1=10000,2=18500,3=20000,4=25000,5=30000');
  const letters = { minRpm: '10000', maxRpm: '20000', dial: 'A=10100,B=14400,C=19800' };
  expect(withPositions(letters, 4)).toBe('A=10100,B=14400,C=19800,4=20000');
  expect(withPositions(letters, 2)).toBe('A=10100,B=14400');
});

it('refuses a position count it cannot fill', () => {
  for (const count of [1, 2.5, 101, NaN]) expect(withPositions({ ...range, dial: even }, count)).toBeNull();
  expect(withPositions({ minRpm: 'invalid', maxRpm: '20000', dial: '1=12000,2=18500' }, 4)).toBeNull();
});

it('names the positions that differ from the even spread', () => {
  const typed = { ...range, dial: even.replace('3=18000', '3=17000') };
  expect(editedRows(typed)).toEqual([false, false, true, false, false, false]);
  expect(editedRows({ ...range, dial: even })).not.toContain(true);
  expect(dialText(dialRows(range))).toBe(even);
  expect(evenSpread({ minRpm: '30000', maxRpm: '10000' }, 6)).toEqual([]);
});
