import type { ProjectStore } from '../store.ts';
import { blobCrc } from './crc32.ts';
import { exportProjectZip, type ExportOptions } from './export.ts';
import { readProjectArchive, type ImportOptions } from './import.ts';
import { MAX_ENTRIES, MAX_MANIFEST } from './paths.ts';
import { entryBytes, readZip, type ZipEntry } from './reader.ts';
import { writeZip, type ZipSource } from './writer.ts';

type Scope = { active?(): boolean };
function checkScope(options: Scope): void {
  if (options.active && !options.active()) throw new Error('The account changed. Try again.');
}

const path = (i: number) => `projects/${i + 1}.zip`;

export async function exportProjects(store: ProjectStore, options: ExportOptions & Scope = {}): Promise<Blob> {
  const projects = store.list;
  if (!projects.length) throw new Error('No projects to download.');
  if (projects.length >= MAX_ENTRIES) throw new Error('Download up to 999 projects together.');
  const index = projects.map(({ id, name }, i) => ({ id, name, file: path(i) }));
  const manifest = new Blob([JSON.stringify(index, null, 2)]);
  if (manifest.size > MAX_MANIFEST) throw new Error('The project index is too large.');
  async function* sources(): AsyncGenerator<ZipSource> {
    yield { name: 'index.json', blob: manifest };
    for (const [i, row] of index.entries()) {
      checkScope(options);
      const blob = await exportProjectZip(store, row.id, options, projects[i]);
      yield { name: row.file, blob };
    }
  }
  const result = await writeZip(sources(), 'bundle');
  // Another tab can change IndexedDB without changing this tab's list.
  const stored = await store.storedProjects();
  checkScope(options);
  const snapshot = new Map(projects.map(p => [p.id, JSON.stringify(p)]));
  if (stored.length !== snapshot.size || stored.some(p => snapshot.get(p.id) !== JSON.stringify(p)) ||
      JSON.stringify(projects) !== JSON.stringify(store.list)) throw new Error('Projects changed. Reload and download again.');
  return result;
}

async function readIndex(entries: Map<string, ZipEntry>): Promise<unknown[]> {
  const index = entries.get('index.json');
  if (!index || index.blob.size > MAX_MANIFEST) throw new Error('Choose a ZIP from Download all projects.');
  const bytes = await entryBytes(index);
  let rows: unknown;
  try { rows = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new Error('The project index is unreadable.'); }
  if (!Array.isArray(rows) || !rows.length || rows.length !== entries.size - 1) {
    throw new Error('The project index does not match the ZIP.');
  }
  return rows;
}

/** Check the entire backup first. Keep only slices between projects. */
async function checkedProjects(file: Blob, options: ImportOptions & Scope): Promise<Blob[]> {
  const entries = await readZip(file, 'bundle');
  const rows = await readIndex(entries);
  const ids = new Set<string>();
  const result: Blob[] = [];
  for (const [i, row] of rows.entries()) {
    checkScope(options);
    const entry = entries.get(path(i));
    if (!entry || await blobCrc(entry.blob) !== entry.crc) throw new Error(`${path(i)} is missing or damaged.`);
    const { project } = await readProjectArchive(entry.blob, options);
    if (!row || typeof row !== 'object' || !('file' in row) || row.file !== entry.name ||
        !('id' in row) || row.id !== project.id || !('name' in row) || row.name !== project.name || ids.has(project.id)) {
      throw new Error(`${entry.name} does not match the project index.`);
    }
    ids.add(project.id);
    result.push(entry.blob);
  }
  return result;
}

export async function importProjects(store: ProjectStore, file: Blob, options: ImportOptions & Scope = {}): Promise<number> {
  const archives = await checkedProjects(file, options);
  let count = 0;
  for (const zip of archives) {
    try {
      checkScope(options);
      await store.importZip(zip, options);
      count++;
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Check available storage.';
      throw new Error(`Imported ${count} of ${archives.length}. Stopped at ${path(count)}. ${reason}`);
    }
  }
  return count;
}
