/**
 * The demo project brings its own tools (owner, 2026-12-31): the end mill its program cuts with, and the six samples.
 * Every other project uses My tools, so a person's T1 is always theirs.
 */
import { computed } from '@preact/signals';
import type { Project } from '@synthetos/library';
import { demoSlot, looksLikeDemoFile } from '../wizard/demoProgram.ts';
import { analysisFile } from './analysisFile.ts';
import { toolStore, type ToolEntry } from './library.ts';
import { DEMO_TOOL, SEED_TOOLS } from './librarySeed.ts';
import { isSampleFile } from './samples.ts';
import { freeToolNumber } from './tools/freeNumber.ts';

/** The demo's end mill with its T number in a new demo project: the next one after the samples. */
export const DEMO_ENTRY: ToolEntry = { number: freeToolNumber(SEED_TOOLS), store: null, tool: DEMO_TOOL };

/** The demo's tools. An older demo project has another number in its file and keeps it. */
export function demoTools(number = DEMO_ENTRY.number): readonly ToolEntry[] {
  return [{ ...DEMO_ENTRY, number }, ...SEED_TOOLS.filter((e) => e.number !== number)];
}

/** The tools a project can use: the demo's own, or My tools. */
export function projectTools(project: Pick<Project, 'files' | 'setup'>): readonly ToolEntry[] {
  if (!project.files.some(looksLikeDemoFile)) return toolStore.value.value;
  return demoTools(project.setup.tools.find((t) => t.id.startsWith(DEMO_TOOL.id))?.number);
}

/** Run's own programs name tools the person does not have: the demo's, and the sample files on the Job page. */
const ownTools = computed(() => {
  const bytes = analysisFile.value?.file.bytes;
  if (bytes === undefined) return null;
  const slot = demoSlot(bytes);
  if (slot !== null) return demoTools(slot);
  return isSampleFile(bytes) ? SEED_TOOLS : null;
});

/** The tools the open file is read with: My tools, or the ones Run's own program brings. */
export const jobTools = computed(() => ownTools.value ?? toolStore.value.value);
