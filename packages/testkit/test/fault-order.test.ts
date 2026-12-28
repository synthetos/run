import { expect, it } from 'vitest';
import { ByteFaults, validateFaultPlan, type Fault } from '../src/faults.ts';
import { SeededRng } from '../src/rng.ts';

const direction = 'toDevice';
const plan = validateFaultPlan({ faults: [
  { kind: 'corrupt', direction, select: { at: [1, 2] }, xor: 1 },
  { kind: 'duplicate', direction, select: { probability: 1, fromByte: 1, toByte: 3 } },
  { kind: 'drop', direction, select: { at: [2] } },
  { kind: 'ringOverrun', atByte: 2 },
  { kind: 'disconnect', direction, atByte: 3 },
] });

it.each(['toHost', 'toDevice'] as const)('combines faults in plan order for %s', dir => {
  const faults = new ByteFaults(plan, dir, new SeededRng(123));
  const fates = Array.from(new TextEncoder().encode('G1X2\n'), byte => faults.next(byte));
  expect(fates).toMatchSnapshot();
  expect(faults.index).toBe(5);
});

const invalid: [Fault, string][] = [
  [{ kind: 'corrupt', direction, select: { at: [] }, xor: 0 }, 'select.at must be a non-empty list of byte indices'],
  [{ kind: 'drop', direction, select: { probability: 1, fromByte: 2, toByte: 2 } }, 'toByte must be after fromByte'],
  [{ kind: 'xoffBurst', atMs: 0, holdMs: 3, everyMs: 3, repeat: 2 }, 'everyMs must exceed holdMs when repeating'],
  [{ kind: 'ringOverrun', atByte: -1, count: 0 }, 'atByte must be a byte index'],
];

it.each(invalid)('reports the first invalid field of %j', (fault, message) => {
  const check = () => validateFaultPlan({ faults: [{ kind: 'boardReset', atMs: 10 }, fault] });
  expect(check).toThrow(`fault 1 (${fault.kind}): ${message}`);
});
