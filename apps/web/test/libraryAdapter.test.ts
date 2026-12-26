import { expect, it } from 'vitest';
import {
  FAMILY_COLOR, SEED_SETUP, hostOf, machineStore, materialColor, money, newTool,
  sampleFixture, selectedMachine, selectedMachineStore, toolStore, toolsByNumber,
} from '../src/workspace/library.ts';
import { storedBinding } from '../src/workspace/storage.ts';

it('reflects stored selections even when the selected profile arrives later', () => {
  const profiles = machineStore.value.peek();
  const selection = selectedMachineStore.value.peek();
  const machine = {
    id: 'mill', name: 'My mill', templateId: 'custom', drive: 'any',
    travel: { x: 100, y: 80, z: 40 }, spindle: '', createdAt: '',
  };
  try {
    storedBinding('machine-selected')!.show(machine.id);
    expect(selectedMachine.value).toBeNull();
    storedBinding('machines')!.show([machine]);
    expect(selectedMachine.value).toBe(machine);
    storedBinding('machines')!.show([null]);
    expect(selectedMachine.value).toBe(machine);
  } finally {
    machineStore.value.value = profiles;
    selectedMachineStore.value.value = selection;
  }
});

it('sorts displayed tools without changing the stored order', () => {
  const previous = toolStore.value.peek();
  const entries = [10, 2].map(number => ({ number, tool: newTool(number), store: null }));
  try {
    storedBinding('tools.v2')!.show(entries);
    expect(toolsByNumber(toolStore.value.value).map(t => t.number)).toEqual([2, 10]);
    expect(toolStore.value.value.map(t => t.number)).toEqual([10, 2]);
  } finally {
    toolStore.value.value = previous;
  }
});

it('keeps MDF as the initial stock and resizes the fixture outline independently of its hole grid', () => {
  expect(SEED_SETUP.stock.materialRef.id).toBe('builtin.mdf');
  const fixture = sampleFixture(400, 250);
  expect(fixture.outline).toHaveLength(28);
  expect(fixture.outline[0]).toEqual([388, 0]);
  expect(fixture.outline[13]).toEqual([388, 250]);
  expect(fixture.holes).toHaveLength(24);
  expect(fixture.holes).toEqual(SEED_SETUP.fixture?.holes);
});

it('preserves material colour, purchase host and price fallbacks', () => {
  expect(materialColor('missing')).toBe(FAMILY_COLOR.aluminium);
  expect(hostOf('https://www.example.org/path')).toBe('example.org');
  expect(hostOf('bad url')).toBe('');
  expect([money(undefined), money(0), money(1.2, 'EUR')]).toEqual(['—', '$0.00', 'EUR 1.20']);
});
