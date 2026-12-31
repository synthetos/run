import { computed, signal } from '@preact/signals';
import { retired } from '../../memberScope.ts';
import { ACTIVE_JOB_PHASES } from '../jobUi.ts';
import { selectedMachine, selectedCoolant, machineRevision } from '../machineBeds.ts';
import type { JobMachine } from '../jobModel.ts';
import { jobTools } from '../demoTools.ts';
import { machineStore, type ToolEntry } from '../libraryStores.ts';
import type { WorkspaceModel } from '../model.ts';

interface Review {
  readonly model: WorkspaceModel;
  readonly epoch: number;
  readonly id: number;
  readonly machine: { name: string | null; coolant: typeof selectedCoolant.value };
  readonly tools: readonly ToolEntry[];
}

// One document, one machine worker. Library edits replace immutable versions.
// Keep the table reviewed at Start across navigation, including manual tool stops.
const review = signal<Review | null>(null);

export function captureRun(model: WorkspaceModel, tools: readonly ToolEntry[], bound: JobMachine | null): void {
  const s = model.live.peek().message?.snapshot;
  const profile = bound && machineStore.value.peek().find(m => m.id === bound.id && machineRevision(m) === bound.revision);
  // A file opened on its own has no bound machine: the strip keeps the chosen machine, as it showed before Start.
  const machine = bound ? { name: bound.name, coolant: profile?.coolant ?? null }
    : { name: selectedMachine.peek()?.name ?? null, coolant: selectedCoolant.peek() };
  if (s?.job) review.value = { model, epoch: s.epoch, id: s.job.id, tools, machine };
}

const running = computed(() => {
  const r = review.value;
  if (!r || retired.value) return null;
  const s = r.model.live.value.message?.snapshot;
  if (!s?.job || s.epoch !== r.epoch || s.job.id !== r.id || !ACTIVE_JOB_PHASES.has(s.job.phase)) return null;
  return r;
});

export const runTools = computed(() => running.value?.tools ?? jobTools.value);

export const stripMachine = computed(() => running.value?.machine ?? {
  name: selectedMachine.value?.name ?? null, coolant: selectedCoolant.value,
});
