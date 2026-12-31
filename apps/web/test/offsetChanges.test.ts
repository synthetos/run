import { expect, it } from 'vitest';
import { offsetChanges } from '../src/machine-worker/offsetChanges.ts';

const zeros = Object.fromEntries([54, 55, 56, 57, 58, 59].flatMap(n => [...'xyzabc'].map(axis => ['g' + n + axis, 0])));
it('compares G54 through G59 at display precision and ignores temporary offsets and saved positions', () => {
  expect(offsetChanges(zeros, { ...zeros, g54x: .0004, g92x: 1, g28y: 2, g30z: 3 })).toEqual({ read: true, changes: [] });
  expect(offsetChanges({ ...zeros, g59c: 3 }, zeros)).toEqual({
    read: true, changes: [{ offset: 'G59', axis: 'C', before: 3, now: 0 }],
  });
});
it('lists every value reset by a chip erase, even when the settings match', () => {
  expect(offsetChanges(Object.fromEntries(Object.keys(zeros).map(k => [k, 1])), zeros).changes).toHaveLength(36);
});
it('does not claim a match for partial, invalid or absent reads and retains known differences', () => {
  expect(offsetChanges({}, zeros).read).toBe(false);
  expect(offsetChanges(zeros, {}).read).toBe(false);
  expect(offsetChanges(zeros, { ...zeros, g58y: NaN }).read).toBe(false);
  expect(offsetChanges({ g54x: 2 }, zeros)).toEqual({ read: false, changes: [{ offset: 'G54', axis: 'X', before: 2, now: 0 }] });
});
