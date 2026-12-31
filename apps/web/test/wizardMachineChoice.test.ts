/** First walk, finding 7: step 2 starts with no machine chosen; a returning person finds their own machine there. */
import { afterEach, expect, it, vi } from 'vitest';
import { accountIdentity, accountState, CHECKING } from '../src/live/account.ts';
import { SetupWizard } from '../src/wizard/SetupWizard.tsx';
import { draftFromTemplate, machineFromDraft } from '../src/wizard/machineDraft.ts';
import { machineDraft } from '../src/wizard/steps/Machine.tsx';
import { emptyCache } from '../src/workspace/cloud/cloudCache.ts';
import { connectSetup, saveSetup } from '../src/workspace/cloud/setupSync.ts';
import { machineStore, selectedMachineStore } from '../src/workspace/library.ts';
import { CATALOGUE } from '../src/workspace/machineDrawings.ts';
import { byAttr, one, root } from './tree.ts';

vi.mock('preact/hooks', async original => ({
  ...await original<typeof import('preact/hooks')>(),
  useEffect: () => undefined,
}));

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  machineDraft.value = null;
  machineStore.set([]);
  selectedMachineStore.set(null);
  accountIdentity.value = null;
  accountState.value = CHECKING;
  vi.unstubAllGlobals();
});

function stepTwo(machineId: string | null) {
  vi.stubGlobal('location', { origin: 'https://run.synthetos.com', pathname: '/' });
  accountIdentity.value = { subject: 'sample', display: '@sample', canConnect: true };
  accountState.value = { status: 'signed-in', signIn: true, display: '@sample', message: null };
  const link = connectSetup(emptyCache(), { persist: () => true, change: vi.fn() });
  stop = link.stop;
  link.refreshed();
  saveSetup({ step: 2, done: [1], machineId });
  const page = root(SetupWizard({ model: null, onView: vi.fn() }));
  return { select: one(page, e => e.tag === 'select'), next: one(page, byAttr('data-action', 'wizard-next')) };
}

it('a first visit has no machine chosen and Next off', () => {
  const { select, next } = stepTwo(null);
  expect(select.props['value']).toBe('');
  expect(next.props['disabled']).toBe(true);
});

it('a returning person keeps the machine they chose', () => {
  const shapeoko = CATALOGUE.find(t => t.id === 'shapeoko')!;
  const mine = machineFromDraft(draftFromTemplate(shapeoko), null, null, '2026-12-31T12:00:00Z');
  machineStore.set([mine]);
  const { select, next } = stepTwo(mine.id);
  expect(select.props['value']).toBe('shapeoko');
  expect(next.props['disabled']).toBe(false);
});
