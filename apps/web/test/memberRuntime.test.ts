import { expect, it, vi } from 'vitest';
import { documentBoundary, retired } from '../src/memberScope.ts';
import { openRepository } from '../src/firmware/store.ts';
import { openDeviceSafety } from '../src/live/deviceSafety.ts';
import { browserRecordStore, loadStoredLibraries, memoryRecordStore } from '../src/workspace/storage.ts';
import { makeProjectStore } from '../src/projects/browserStore.ts';
import { descriptionDrafts, rememberDescription } from '../src/projects/descriptionDrafts.ts';
import { toolStore, machineStore, selectedMachineStore, ownMaterialStore, myMaterialStore } from '../src/workspace/libraryStores.ts';
import { draftJobStore, activeJobStore } from '../src/workspace/jobModel.ts';
import { uiLevel } from '../src/workspace/jobWorkflow.ts';
import { savedReading } from '../src/workspace/analysisInputs.ts';
import { advisorProfiles } from '../src/workspace/advisorState.ts';
import { draftStore } from '../src/workspace/boardFacts.ts';
import { draftOwner } from '../src/workspace/settings/boardChange.ts';
import { toolUnits } from '../src/workspace/tools/preferences.ts';
import { savePlan } from '../src/workspace/jobUi.ts';
import { saveBreakpoints } from '../src/preview/gcodeList.ts';
import { rememberThickness } from '../src/workspace/probe/probeMemory.ts';
import { recordExport } from '../src/workspace/backupHistory.ts';
import { dismiss } from '../src/workspace/notes/Dismissable.tsx';
import { emptyCache, saveUnderLock } from '../src/workspace/cloud/cloudCache.ts';
import { toggleTheme } from '../src/theme/theme.ts';
import { saveDockHeight } from '../src/workspace/dock/dockSize.ts';
import { History } from '../src/terminal/history.ts';
import { dismissOffer } from '../src/firmware/offerMemory.ts';

function recordingStorage() {
  const reads: string[] = [];
  const writes: string[] = [];
  const data = new Map<string, string>();
  return {
    reads, writes, data,
    getItem(key: string) { reads.push(key); return data.get(key) ?? null; },
    setItem(key: string, value: string) { writes.push(key); data.set(key, value); },
    removeItem(key: string) { writes.push(key); data.delete(key); },
  };
}

function exerciseStores(local: ReturnType<typeof recordingStorage>) {
  toolStore.set(toolStore.current());
  machineStore.set([]);
  selectedMachineStore.set('lathe');
  ownMaterialStore.set([]);
  myMaterialStore.set([]);
  activeJobStore.set(null);
  draftJobStore.set(null);
  draftStore.set({ xvm: 5 });
  draftOwner.set('board');
  advisorProfiles.set({});
  savedReading.set(null);
  uiLevel.set('advanced');
  toolUnits.set(toolUnits.current());
  savePlan('part', { x: 1, y: 0, z: 0 });
  saveBreakpoints('part', [2]);
  rememberThickness('board', 3);
  recordExport('projects');
  dismiss('hint');
  saveDockHeight(220);
  new History('default').add('M9');
  dismissOffer('board', '1');
  toggleTheme({ documentElement: { getAttribute: () => null, setAttribute() {} }, querySelectorAll: () => [] }, () => local, () => false);
  saveUnderLock(local, 'alice', emptyCache());
}

it('boots the registered workspace stores as Alice and retires private draft state', async () => {
  const local = recordingStorage();
  const tab = recordingStorage();
  const databases: string[] = [];
  const factory = { open(name: string) { databases.push(name); throw new Error('record only'); } } as unknown as IDBFactory;
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', tab);
  vi.stubGlobal('indexedDB', factory);
  const bind = documentBoundary(() => true, loadStoredLibraries, vi.fn());
  bind('alice');
  exerciseStores(local);
  await browserRecordStore();
  await expect(openRepository(factory)).rejects.toThrow('record only');
  await expect(openDeviceSafety(factory)).rejects.toThrow('record only');
  const project = await makeProjectStore(memoryRecordStore()).create('Alice');
  rememberDescription(project, 'unsent');
  expect(descriptionDrafts.peek().size).toBe(1);
  // run.ws partitions project and blob keys inside the DB. Board recovery and safety are device-wide.
  expect(databases.sort()).toEqual(['device-safety', 'run-backups', 'run.ws']);
  expect(local.writes.length).toBeGreaterThan(20);
  expect(tab.writes).toContain('member/alice/run.project-descriptions.v1');
  for (const name of [...local.reads, ...local.writes, ...tab.reads, ...tab.writes]) {
    // Existing sync queue has its own stable subject namespace.
    expect(name === 'run.cloud-cache.alice' || name.startsWith('member/alice/'), name).toBe(true);
  }
  expect(bind('bob')).toBe(false);
  expect(retired.peek()).toBe(true);
  expect(descriptionDrafts.peek().size).toBe(0);
  expect(tab.data.get('member/alice/run.project-descriptions.v1')).toContain('unsent');
  vi.unstubAllGlobals();
});
