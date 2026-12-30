/**
 * The file Analyze shows. Run reads the open file again when a board connects or leaves, and `currentFile` is null
 * until that is done. Analyze keeps the last reading for that time, so the page stays and nothing typed is lost.
 * Closing the file, or opening another, changes the job's file: then the old reading goes at once.
 */
import { computed } from '@preact/signals';
import { currentFile, previewRead, type OpenFile } from './fileBridge.ts';
import { activeJob } from './jobModel.ts';

export interface AnalysisFile {
  readonly file: OpenFile;
  /** The same for every reading of the same file, so answers and the open card outlive a new reading. */
  readonly key: unknown;
}

let last: { readonly file: OpenFile; readonly hash: string | null } | null = null;

export const analysisFile = computed<AnalysisFile | null>(() => {
  const file = currentFile.value;
  const hash = activeJob.value?.file?.hash ?? null;
  // A new job names its file before that file is read: the reading keeps the hash it arrived with.
  if (file !== null && file !== last?.file) last = { file, hash };
  if (file === null && (!previewRead.value?.loading || hash === null || last?.hash !== hash)) last = null;
  return last === null ? null : { file: last.file, key: last.hash ?? last.file };
});
