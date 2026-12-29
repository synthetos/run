import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { machineStore, selectedMachineStore } from '../src/workspace/libraryStores.ts';
import { MachinesView } from '../src/workspace/views/MachinesView.tsx';
import { machine } from './syncFixtures.ts';

it('offers the only saved machine in a second browser without binding it', () => {
  const old = machineStore.value.peek();
  const selection = selectedMachineStore.value.peek();
  try {
    machineStore.value.value = [machine];
    selectedMachineStore.value.value = 'archived';
    const html = renderToString(h(MachinesView, { model: null, onView: () => undefined }));
    expect(html.includes('aria-label="Your machines"')).toBe(true);
    expect(html.includes(machine.name)).toBe(true);
    expect(selectedMachineStore.value.peek()).toBe('archived');
  } finally {
    machineStore.value.value = old;
    selectedMachineStore.value.value = selection;
  }
});
