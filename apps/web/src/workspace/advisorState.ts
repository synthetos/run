import { batch, computed, signal } from '@preact/signals';
import { activeToolAt, changeAt } from '@synthetos/gcode';
import { UNNAMED_TOOL } from '../preview/activeTool.ts';
import { analysisFile } from './analysisFile.ts';
import { jobTools } from './demoTools.ts';
import { currentFile } from './fileBridge.ts';
import { material, selectedMachine } from './library.ts';
import { advisorCheck, advisorFile, advisorMachine, advisorRow, type AdvisorFields, type FileOperation } from './advisorModel.ts';
import { cutKind } from './cutKind.ts';
import { activeJob, SEED_JOB } from './jobModel.ts';
import { isObject, stored } from './storage.ts';

const validFields = (v: unknown): v is Record<string, AdvisorFields> => isObject(v) && Object.values(v).every((f) => isObject(f) && Object.values(f).every((s) => typeof s === 'string'));
/** Supplements only: existing profile axis limits always take precedence. */
export const advisorProfiles = stored<Record<string, AdvisorFields>>('advisor.profiles.v1', {}, validFields);
/** Answers belong to one file, whichever reading of it is shown (analysisFile.ts). */
const operationInputs = signal<{ key: unknown; fields: Record<string, AdvisorFields> }>({ key: null, fields: {} });
const fileKey = (): unknown => analysisFile.value?.key ?? null;
export const advisorOperations = computed(() => {
  const preview = analysisFile.value?.file.preview;
  return preview === undefined ? { operations: [], problem: null } : advisorFile(preview);
});
/** The active job's stock material (the Job record owns the setup; the seed draft before any job exists). */
export const advisorStock = computed(() => material((activeJob.value ?? SEED_JOB).setup.stock.materialRef.id));
export const machineFields = computed(() => advisorProfiles.value.value[selectedMachine.value?.id ?? ''] ?? {});
export const machineInput = computed(() => advisorMachine(selectedMachine.value, machineFields.value));
export function operationFields(id: string): AdvisorFields {
  return operationInputs.value.key === fileKey() ? operationInputs.value.fields[id] ?? {} : {};
}
export function setOperationField(id: string, key: string, value: string): void {
  const fields = operationInputs.value.key === fileKey() ? operationInputs.value.fields : {};
  operationInputs.value = { key: fileKey(), fields: { ...fields, [id]: { ...fields[id], [key]: value } } };
}
/** An operation's answers: what the user set, with the kind of cut its own name states until they change it. */
export function operationAnswers(operation: FileOperation): AdvisorFields {
  const kind = cutKind(operation.name);
  return { ...(kind === null ? {} : { kind }), ...operationFields(operation.id) };
}
export function setMachineFields(fields: AdvisorFields): void {
  const id = selectedMachine.value?.id;
  if (id === undefined) return;
  advisorProfiles.set({ ...advisorProfiles.value.value, [id]: fields });
}
export const advisorRows = computed(() => {
  const file = advisorOperations.value;
  const input = machineInput.value;
  return file.operations.map((o) => advisorRow(o, operationAnswers(o), input.machine, advisorStock.value, jobTools.value, file.problem, input.problem));
});
export const advisorSummary = computed(() => currentFile.value === null ? advisorCheck([]) : advisorOperations.value.problem === null ? advisorCheck(advisorRows.value) : 'Feeds: fix the blocked lines in Analyze before reviewing cutting speeds.');

/** The operations cut with the tool already in the spindle: before the first tool change, or after a change to T0. */
const spindleOperations = computed(() => {
  const tools = currentFile.value?.preview?.tools;
  if (tools === undefined) return [];
  return advisorOperations.value.operations.filter(({ tool, line }) =>
    tool === null && (changeAt(tools, line) < 0 || activeToolAt(tools, line) === UNNAMED_TOOL));
});

/**
 * The tool the user said is already in the spindle (Check or Analyze) for the cuts the open file names no tool for,
 * or null: one T number when every such choice agrees, null when none is made or two disagree. The 3D preview
 * carves those lines with it (preview/carveTools.ts): the user's own statement, never a guess. Display only.
 */
export const spindleToolChoice = computed<number | null>(() => {
  const picks = new Set<number>();
  for (const o of spindleOperations.value) {
    const t = Number(operationFields(o.id)['tool']);
    if (Number.isInteger(t) && t > 0) picks.add(t);
  }
  return picks.size === 1 ? ([...picks][0] ?? null) : null;
});

/** Check's one answer for all of those cuts. Analyze shows it on each operation. */
export function chooseSpindleTool(number: string): void {
  batch(() => { for (const o of spindleOperations.peek()) setOperationField(o.id, 'tool', number); });
}

