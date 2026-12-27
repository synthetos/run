import { readProject, type Project } from '@synthetos/library';
import { readStoredBlob } from '../../projects/blobStore.ts';
import { copyProject } from '../../projects/copyProject.ts';
import { sha256Hex } from '../../projects/image.ts';
import type { RecordStore } from '../storage.ts';
import { accountKey, isBrowserKey } from './projectStorageKeys.ts';
import type { ProjectContext } from './projectSync.ts';
import { isRecordId } from './recordId.ts';

interface StagedBlob { id: string; hash: string; blob: Blob }

/** Read only browser bytes, never a same-id account fallback. Verify everything before the first write. */
async function stage(records: RecordStore, source: Project): Promise<Map<string, StagedBlob>> {
  const staged = new Map<string, StagedBlob>();
  for (const file of [...source.files, ...source.images]) {
    if (!isBrowserKey(file.id) || staged.has(file.id)) throw new Error(`${file.name} has an invalid or repeated file id.`);
    const blob = await readStoredBlob(records, file.id);
    if (!blob || blob.size !== file.size) throw new Error(`${file.name} is missing or incomplete in this browser.`);
    const hash = await sha256Hex(await blob.arrayBuffer());
    if (file.hash !== undefined && file.hash !== hash) throw new Error(`${file.name} does not match the browser project.`);
    staged.set(file.id, { id: crypto.randomUUID(), hash, blob });
  }
  return staged;
}

function rebind(project: Project, staged: Map<string, StagedBlob>): Project {
  const fileId = (id: string) => staged.get(id)?.id ?? id;
  const jobs = project.jobs.map(job => ({
    ...job,
    file: job.file?.fileId == null ? job.file : { ...job.file, fileId: fileId(job.file.fileId) },
    setup: { ...job.setup, references: job.setup.references.map(ref => ({ ...ref, fileId: fileId(ref.fileId) })) },
  }));
  return {
    ...project, jobs,
    cover: project.cover === null ? null : fileId(project.cover),
    files: project.files.map(file => ({ ...file, id: fileId(file.id) })),
    images: project.images.map(image => ({ ...image, id: fileId(image.id), hash: staged.get(image.id)!.hash })),
  };
}

/** Caller checks cached account ids and enqueues the returned record only while the session remains active. */
export async function copyLocalProject(context: ProjectContext, subject: string, source: Project, id: string): Promise<Project> {
  const { records } = context;
  const read = readProject(source);
  if (!read.ok || !subject || !isBrowserKey(source.id)) throw new Error('This browser project cannot be copied.');
  if (!isRecordId(id) || id === source.id || await records.get('projects', id) !== undefined
    || await records.get('projects', accountKey(subject, id)) !== undefined) throw new Error('Choose a new project id.');
  const staged = await stage(records, read.value);
  const copy = rebind(copyProject(read.value, id, source.name), staged);
  const written: string[] = [];
  try {
    for (const file of staged.values()) {
      const key = accountKey(subject, file.id);
      if (await records.get('blobs', key) !== undefined) throw new Error('The new file id is already in use.');
      await records.put('blobs', key, file.blob);
      written.push(key);
    }
  } catch (error) {
    await Promise.allSettled(written.map(key => records.delete('blobs', key)));
    throw error;
  }
  return copy;
}
