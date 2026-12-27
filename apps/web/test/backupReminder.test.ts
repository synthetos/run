import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, expect, it, vi } from 'vitest';
import { backupDue, lastExport, recordExport } from '../src/workspace/backupHistory.ts';
import { ToolsView } from '../src/workspace/views/tools/ToolsView.tsx';
import { LibraryBackup } from '../src/workspace/views/LibraryBackup.tsx';
import { projectsState } from '../src/projects/store.ts';
import { observingElsewhere } from '../src/workspace/tabControl.ts';
import { downloadAllProjects } from '../src/projects/ProjectZipActions.tsx';
import { project, projectContext } from './syncFixtures.ts';
import { toolStore } from '../src/workspace/library.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';

const today = Date.UTC(2026, 11, 27, 12);
const month = 30 * 86400000;
const original = projectsState.peek();
const tools = toolStore.value.peek();
afterEach(() => {
  observingElsewhere.value = false;
  projectsState.value = original;
  toolStore.value.value = tools;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('counts personal work across both collections, starting at four', () => {
  expect(backupDue(3, 0, null)).toBe(false);
  expect(backupDue(3, 1, null)).toBe(true);
  expect(backupDue(0, 4, null)).toBe(false);
  expect(backupDue(4, 0, today - month + 1, today)).toBe(false);
  expect(backupDue(4, 0, today - month, today)).toBe(true);
});

it('stores independent dates locally for the browser and each synced account', () => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v),
  });
  vi.useFakeTimers().setSystemTime(today);
  expect(lastExport('library', 'browser')).toBeNull();
  recordExport('library', 'browser');
  expect(data.size).toBe(1);
  expect(lastExport('library', 'browser')).toBe(today);
  expect(lastExport('projects', 'browser')).toBeNull();
  expect(lastExport('library', 'account.alex')).toBeNull();
  recordExport('projects', 'account.alex');
  expect(lastExport('projects', 'account.alex')).toBe(today);
  expect(lastExport('projects', 'account.jo')).toBeNull();
});

it('keeps the date in memory when storage is blocked', () => {
  vi.stubGlobal('localStorage', { setItem() { throw new Error('blocked'); } });
  vi.useFakeTimers().setSystemTime(today);
  recordExport('library', 'account.blocked');
  expect(lastExport('library', 'account.blocked')).toBe(today);
});

it('excludes untouched starters, offers one quiet reminder and hides it while live or away', () => {
  const render = (live = false, active = true) => renderToString(h(LibraryBackup, { live, active }));
  projectsState.value = { loaded: true, persistent: true, list: ['a','b','c'].map(id => project(id)) };
  expect(render()).toContain('Never exported');
  expect(render()).not.toContain('Back up your work.');
  toolStore.value.value = SEED_TOOLS.map((entry, i) => i ? entry : { ...entry, tool: { ...entry.tool, name: 'My edited tool' } });
  expect(render().match(/Back up your work\./g)).toHaveLength(1);
  expect(render()).toContain('Download all projects');
  expect(render(true)).not.toContain('Back up your work.');
  expect(render(false, false)).not.toContain('Back up your work.');
  observingElsewhere.value = true;
  expect(render()).not.toContain('Back up your work.');
});

it('does not mark a failed all-projects export as a backup', async () => {
  const setItem = vi.fn();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem });
  await expect(downloadAllProjects(projectContext().local, vi.fn())).rejects.toThrow('No projects');
  expect(setItem).not.toHaveBeenCalled();
});

it('shows a project-only reminder and clears it after a complete project export', () => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v),
  });
  const render = () => renderToString(h(LibraryBackup, { live: false, active: true }));
  projectsState.value = { loaded: true, persistent: true, list: ['a', 'b', 'c', 'd'].map(id => project(id)) };
  expect(render()).toContain('Download all projects');
  recordExport('projects');
  expect(render()).not.toContain('Back up your work.');
  expect(render()).toContain('Never exported');
  recordExport('library');
  expect(render()).toContain('Last exported:');
});

it('labels untouched starter tools and counts only edits for export, even with reminders off', () => {
  const render = () => renderToString(h(LibraryBackup, { live: true, active: true }));
  const tags = () => renderToString(h(ToolsView, null)).match(/Built-in/g) ?? [];
  toolStore.value.value = SEED_TOOLS;
  expect(render()).toContain('0 personal items');
  expect(tags()).toHaveLength(SEED_TOOLS.length);
  toolStore.value.value = SEED_TOOLS.map((entry, i) => i ? entry : { ...entry, tool: { ...entry.tool, notes: 'Edited' } });
  expect(render()).toContain('1 personal item<');
  expect(tags()).toHaveLength(SEED_TOOLS.length - 1);
});
