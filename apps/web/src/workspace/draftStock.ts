import type { FileStock } from '../gcode-worker/fileStock.ts';
import { SEED_JOB, withSetup, type Job } from './jobModel.ts';
import { stockWithPatch } from './cornerPosition.ts';

// Called only for a newly picked file. Revision 1 is the empty draft,
// revision 2 attaches the file. Any edit while the preview loads wins.
export function fillDraftStock(job: Job, stated: FileStock | null): Job {
  if (!stated || !job.file || job.projectId !== null || job.revision !== 2 || job.machine ||
      job.setup.fixture || job.setup.stockOutline || job.setup.clamps.length ||
      JSON.stringify(job.setup.stock) !== JSON.stringify(SEED_JOB.setup.stock)) return job;
  const { width, depth, thickness } = stated;
  const stock = job.setup.stock;
  if (width === stock.width && depth === stock.depth && thickness === stock.thickness) return job;
  return withSetup(job, { stock: stockWithPatch(stock, { width, depth, thickness }) });
}
