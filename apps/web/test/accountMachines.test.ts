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

it('names newer machines without offering an editable profile', async () => {
  const { librarySyncView } = await import('../src/workspace/cloud/librarySync.ts');
  const before = librarySyncView.peek();
  try {
    librarySyncView.value = { ...before, mode: 'account', newerMachines: [{ id: machine.id, name: 'Future router' }] };
    const html = renderToString(h(MachinesView, { model: null, onView: () => undefined }));
    expect(html).toContain('Future router');
    expect(html).toContain('Made with a newer version of Run. Reload this page.');
    expect(html).not.toContain('Future router</button>');
  } finally { librarySyncView.value = before; }
});
