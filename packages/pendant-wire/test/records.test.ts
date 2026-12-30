import { expect, it } from 'vitest';
import { decode, encode, decodeStructure, checkState } from '../src/index.ts';

it('separates structural checks from axes and current job matching', () => {
  const bytes = new Uint8Array(54);
  bytes.set([2,65,1]);
  bytes[22] = 1;
  bytes[24] = 1;
  const record = decodeStructure('pc', bytes);
  if (!record) throw new Error();
  expect(checkState(record, { machine: 0, axes: 6 }, 0)).toBe('waiting');
  expect(checkState(record, { machine: 0, axes: 7 }, 0)).toBe('ok');
  expect(Reflect.apply(encode, null, ['pc', record])).toBeNull();
  for (const axes of [-1, 8, 1.5]) expect(encode('pc', record, axes)).toBeNull();
  for (const action of [4,5,6]) {
    const stop = { id: 4, action, target: 1 };
    expect(checkState(stop, null, 2)).toBe('asPause');
    expect(checkState(stop, null, 1)).toBe('ok');
  }
});

it('accepts only structurally valid stop targets in either codec direction', () => {
  for (const action of [1, 2, 3, 4, 5, 6]) {
    for (const target of [0, 1]) {
      const stop = { id: 4, opId: 1, action, target, machine: 0 };
      const valid = action <= 2 ? target === 0 : action !== 3 || target > 0;
      const wire = Uint8Array.of(2, 4, 1, 0, 0, 0, action, target, 0, 0, 0, 0, 0, 0, 0);
      expect(encode('phone', stop, 7)).toEqual(valid ? wire : null);
      expect(decode('phone', wire, 7)).toEqual(valid ? stop : null);
    }
  }
});

it('checks every Status validity group and required MachineInfo axis mask', () => {
  const blank = new Uint8Array(54);
  blank.set([2, 65, 1]);
  expect(Reflect.apply(decode, null, ['pc', blank])).toBeNull();
  const groups = [[17, 18, 24, 28, 32], [36], [40], [42, 46], [48], [52], [53], [8], [6]];
  for (const [bit, offsets] of groups.entries()) {
    for (const at of offsets) {
      const wire = blank.slice();
      wire[at] = 1;
      expect(decode('pc', wire, 7)).toBeNull();
      new DataView(wire.buffer).setUint16(22, 1 << bit, true);
      const message = decode('pc', wire, 7);
      expect(message).not.toBeNull();
      expect(encode('pc', message, 7)).toEqual(wire);
      expect(encode('pc', { ...message, valid: 0 }, 7)).toBeNull();
      if ([24, 28, 32].includes(at)) {
        const axes = 7 ^ (1 << ((at - 24) / 4));
        expect(decode('pc', wire, axes)).toBeNull();
        expect(encode('pc', message, axes)).toBeNull();
      }
    }
  }
  for (const axes of [-1, 8, 1.5]) expect(decode('pc', blank, axes)).toBeNull();
});

it('requires a noninitial SessionConfirmed counter', () => {
  expect(encode('pc', { id: 82, n: 1 }, 7)).toBeNull();
  expect(encode('pc', { id: 82, n: 2 }, 7)).toEqual(Uint8Array.of(2, 82, 2, 0, 0, 0));
});
