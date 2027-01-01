import { confirming, reviewOpen } from './settings/reviewState.ts';
import { uiLevel } from './jobWorkflow.ts';
import { signal } from '@preact/signals';

/** Shared navigation only; selecting a Board section never sends a command. */
export type BoardTab = 'setup' | 'overview' | 'motors' | 'axes' | 'inputs' | 'io' | 'settings' | 'backups' | 'firmware';
export const boardTab = signal<BoardTab>('overview');

export const visitTables = signal(false);
export const requestedPart = signal<string | null>(null);

/** Table-only links borrow Advanced for this visit without changing the saved level. */
export function openBoard(tab: BoardTab, part?: string): void {
  const simple = uiLevel.value.value === 'simple';
  if (simple && part && !confirming.peek()) reviewOpen.value = false;
  requestedPart.value = simple ? part ?? null : null;
  visitTables.value = simple && !part && !['setup','overview','firmware','backups'].includes(tab);
  boardTab.value = simple && part ? 'setup' : tab;
}

/** The Firmware tab's sub-tab (views/board/firmwareTabs.ts); null is the first, Update. */
export const firmwareSubTab = signal<string | null>(null);

/** Open Board → Firmware → Update (the update offer, a control block, the read-only notice's Update firmware). */
export function openFirmwareUpdate(): void {
  firmwareSubTab.value = 'update';
  openBoard('firmware');
}

/** A view another part of the page asks the shell to show ("Set up homing" opens Board, C17); the shell clears it. */
export const viewRequest = signal<string | null>(null);

/** A release Board → Firmware should bring into view and mark (the update offer's "Go to update"); the view clears it. */
export const releaseRequest = signal<string | null>(null);

/**
 * A release whose update flow Board → Firmware → Update should start, as its row's own button does (owner 169): the
 * image is fetched and checked, then C6 asks. Nothing is written before C6. The view takes it once and clears it;
 * when the row could not start right now, nothing happens and the rows stay on screen.
 */
export const updateRequest = signal<string | null>(null);

/** Opens Board → Firmware → Update and starts that release's flow (the site-wide Update firmware buttons). */
export function startFirmwareUpdate(file: string): void {
  openFirmwareUpdate();
  releaseRequest.value = file;
  updateRequest.value = file;
  viewRequest.value = 'board';
}

/** A pin Board → This board should open (the coolant toggle's "Set what is wired"); the Overview tab clears it. */
export const pinRequest = signal<string | null>(null);

/** Follow the Board link without adding a non-view fragment to workspace history. */
export function followBoardLink(event: MouseEvent): void {
  event.preventDefault();
  const id = (event.currentTarget as HTMLAnchorElement).hash.slice(1);
  requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'nearest' }));
}

/** Page-local navigation. A visit to Offsets never changes the stored interface level. */
export const visitOffsets = signal(false);
export const boardVisible = signal(false);
