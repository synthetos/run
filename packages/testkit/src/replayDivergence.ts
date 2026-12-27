/** First mismatch between host input and a recording. */
import './marker.ts';

export interface ReplayDivergence {
  readonly step: number;
  readonly reason: 'unexpected-bytes' | 'write-before-expected' | 'write-past-end' | 'write-after-disconnect' | 'write-while-closed';
  readonly expected?: string;
  readonly actual: string;
}

export class ReplayDivergenceError extends Error {
  readonly divergence: ReplayDivergence;
  constructor(d: ReplayDivergence) {
    super(`replay diverged at step ${d.step} (${d.reason}): expected ${d.expected ?? '(nothing)'}, host wrote ${d.actual}`);
    this.name = 'ReplayDivergenceError';
    this.divergence = d;
  }
}
