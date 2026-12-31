/** Navigation state only. Changing a step never commands the machine. */
import { signal } from '@preact/signals';
import { stored } from './storage.ts';

export const JOB_STEPS = [
  { id: 'file', label: 'File' },
  { id: 'stock', label: 'Stock' },
  { id: 'zero', label: 'Zero' },
  { id: 'check', label: 'Check' },
  { id: 'run', label: 'Run' },
] as const;
export type JobStep = typeof JOB_STEPS[number]['id'];
export const jobStep = signal<JobStep>('file');
/** The Job view is the one shown. Its steps stay mounted while another view is (AppShell.ts). */
export const jobViewShown = signal(true);
export type LibrarySection = 'machines' | 'tools' | 'catalog' | 'materials';
export const librarySection = signal<LibrarySection>('machines');
/** Library → Machines: your machine, its board's settings, or the catalogue. Kept while you move around the app. */
export type MachinesTab = 'mine' | 'settings' | 'catalogue';
export const machinesTab = signal<MachinesTab>('mine');

/** Interface level (OD-13): Simple is the hobbyist's one-screen pane; Advanced adds the tabs. Per browser, presentation only. */
export type UiLevel = 'simple' | 'advanced';
const isUiLevel = (v: unknown): v is UiLevel => v === 'simple' || v === 'advanced';
export const uiLevel = stored<UiLevel>('ui-level', 'simple', isUiLevel);
