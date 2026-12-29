/**
 * Step 6's writes (spec §6.3 step 6): the demo project as a real project in the account with the records it
 * references (the demo tool when missing; MDF is builtin), then the file opened on the Job page through the
 * existing opener; or an empty named project (R10). Everything goes through the existing project store and tool
 * library, which the account sync carries; nothing here touches storage of its own.
 */
import { withProjects } from '../projects/browserStore.ts';
import type { ProjectStore } from '../projects/store.ts';
import { executionLock, openProjectFile, type OpenResult } from '../workspace/fileBridge.ts';
import { selectedMachine, toolStore, type ToolEntry } from '../workspace/library.ts';
import { freeToolNumber } from '../workspace/tools/freeNumber.ts';
import { DEMO_NAME, DEMO_STOCK, DEMO_TOOL, demoFile, demoSetup } from './demoProject.ts';

export interface CreateDeps {
  readonly projects: <T>(fn: (s: ProjectStore) => Promise<T>) => Promise<T>;
  readonly open: (projectId: string, fileId: string) => Promise<OpenResult>;
  /** Why another job cannot be opened now (fileBridge.ts executionLock), or null. */
  readonly lock: () => string | null;
}

const LIVE: CreateDeps = { projects: withProjects, open: openProjectFile, lock: () => executionLock.value };

export interface CreateResult { readonly ok: boolean; readonly projectId: string | null; readonly name: string; readonly reason: string | null }

/** The demo tool's library entry, added once when missing. */
export function ensureDemoTool(): ToolEntry {
  const list = toolStore.value.value;
  const byId = new Map(list.map(entry => [entry.tool.id, entry]));
  let id = DEMO_TOOL.id;
  // An edited copy belongs to the member. Give the replacement a distinct, reusable id.
  for (let copy = 2; byId.has(id); copy++) {
    const existing = byId.get(id)!;
    if (existing.tool.type === DEMO_TOOL.type && existing.tool.geometry.diameter === DEMO_TOOL.geometry.diameter) return existing;
    id = `${DEMO_TOOL.id}.${copy}`;
  }
  const entry: ToolEntry = { number: freeToolNumber(list), store: null, tool: { ...DEMO_TOOL, id } };
  toolStore.set([...list, entry]);
  return entry;
}

/** The demo on its own built-in stock (OD-42: the wizard no longer asks for stock). */
export async function createDemo(deps: CreateDeps = LIVE): Promise<CreateResult> {
  const tool = ensureDemoTool();
  const machine = selectedMachine.value;
  const project = await deps.projects(async (s) => {
    const p = await s.create(DEMO_NAME);
    await s.add(p.id, [demoFile(tool.number)]);
    return s.setSetup(p.id, demoSetup(machine, tool, DEMO_STOCK));
  });
  const result = { projectId: project.id, name: project.name };
  const fileId = project.files[0]?.id;
  const lock = deps.lock();
  if (lock !== null) return { ...result, ok: false, reason: lock };
  if (fileId === undefined) return { ...result, ok: false, reason: 'The demo file was not stored.' };
  const opened = await deps.open(project.id, fileId);
  return opened.ok ? { ...result, ok: true, reason: null } : { ...result, ok: false, reason: opened.reason };
}

/** A retry after a refused open (a running job, a missing file): the project the record names, never a second one. */
export async function openExisting(projectId: string, deps: CreateDeps = LIVE): Promise<CreateResult> {
  const project = await deps.projects(async (s) => s.find(projectId));
  if (project === null) return { ok: false, projectId: null, name: '', reason: 'That project no longer exists.' };
  const result = { projectId: project.id, name: project.name };
  const lock = deps.lock();
  if (lock !== null) return { ...result, ok: false, reason: lock };
  const file = project.files.find((f) => f.role === 'gcode');
  if (file === undefined) return { ...result, ok: false, reason: 'This project has no G-code file yet.' };
  const opened = await deps.open(project.id, file.id);
  return opened.ok ? { ...result, ok: true, reason: null } : { ...result, ok: false, reason: opened.reason };
}

export async function createNamed(name: string, deps: CreateDeps = LIVE): Promise<CreateResult> {
  const project = await deps.projects((s) => s.create(name));
  return { ok: true, projectId: project.id, name: project.name, reason: null };
}
