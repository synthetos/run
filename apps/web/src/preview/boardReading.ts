/** What the preview reads a file with from the connected board: its firmware build, and whether M1 stops it (`os`). */
import type { JobUi } from '../workspace/jobUi.ts';

export interface BoardReading {
  readonly firmwareBuild?: number;
  readonly optionalStop?: boolean;
}

export function boardReading({ connected, snapshot }: Pick<JobUi, 'connected' | 'snapshot'>): BoardReading {
  if (!connected || snapshot === null) return {};
  const fb = snapshot.identity?.fb;
  const os = snapshot.values['os'];
  return {
    ...(typeof fb === 'number' ? { firmwareBuild: fb } : {}),
    ...(os?.status === 0 && os.value === 1 ? { optionalStop: true } : {}),
  };
}
