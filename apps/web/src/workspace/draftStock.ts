import type { FileStock } from '../gcode-worker/fileStock.ts';
import { SEED_JOB, withSetup, type Job } from './jobModel.ts';
import { stockWithPatch } from './cornerPosition.ts';

// Called only for a newly picked file. Revision 1 is the empty draft,
// choosing a machine and attaching the file each take one revision. Any edit while the preview loads wins.
export function fillDraftStock(job: Job, stated: FileStock | null): Job {
  const firstFile = job.machine === null ? 2 : 3;
  if (!stated || !job.file || job.projectId !== null || job.revision !== firstFile ||
      job.setup.fixture || job.setup.stockOutline || job.setup.clamps.length ||
      JSON.stringify(job.setup.stock) !== JSON.stringify(SEED_JOB.setup.stock)) return job;
  const { width, depth, thickness } = stated;
  const stock = job.setup.stock;
  if (width === stock.width && depth === stock.depth && thickness === stock.thickness) return job;
  return withSetup(job, { stock: stockWithPatch(stock, { width, depth, thickness }) });
}
