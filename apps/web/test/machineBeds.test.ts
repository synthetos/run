import { afterEach, expect, it } from 'vitest';
import { bedOf, machineRevision, placeholderBed, saveMachineBed, updateMachine } from '../src/workspace/machineBeds.ts';
import { machineStore } from '../src/workspace/libraryStores.ts';
import { machine } from './syncFixtures.ts';

const original = machineStore.value.peek();
afterEach(() => { machineStore.value.value = original; });

const measured = { ...placeholderBed(machine), width: 90, source: { kind: 'measured', note: 'Tape', at: '2026-11-16' } } as const;
const now = () => new Date('2026-11-16T12:00:00Z');

it('advances bed and profile revisions independently without changing a prior snapshot', () => {
  const bed = { ...measured, revision: 4, savedAt: '2026-11-15T12:00:00Z' };
  const profile = { ...machine, revision: 11, bed };
  const other = { ...machine, id: 'machine.two', revision: 7 };
  machineStore.value.value = [profile, other];
  const before = structuredClone(machineStore.value.peek());
  expect(updateMachine(profile.id, { name: 'Renamed' })).toBe(true);
  const renamed = machineStore.value.peek()[0]!;
  expect(renamed).toEqual({ ...profile, name: 'Renamed', revision: 12 });
  expect(bedOf(renamed)).toEqual(before[0]!.bed);
  const saved = saveMachineBed(profile.id, { ...measured, width: 95 }, now);
  expect(saved).toEqual({ ...measured, width: 95, revision: 5, savedAt: now().toISOString() });
  expect(machineStore.value.peek()).toEqual([{ ...renamed, revision: 13, bed: saved }, before[1]]);
  expect(profile).toEqual(before[0]);
  expect(renamed.bed).toEqual(before[0]!.bed);
});

it('starts a legacy profile at revision one and its first measured bed at one', () => {
  machineStore.value.value = [machine];
  expect(machineRevision(machine)).toBe(1);
  expect(bedOf(machine).revision).toBe(0);
  expect(saveMachineBed(machine.id, measured, now)?.revision).toBe(1);
  expect(machineRevision(machineStore.value.peek()[0]!)).toBe(2);
  const saved = machineStore.value.peek();
  expect(updateMachine('missing', { name: 'Other' })).toBe(false);
  expect(saveMachineBed('missing', measured, now)).toBeNull();
  expect(machineStore.value.peek()).toBe(saved);
});
