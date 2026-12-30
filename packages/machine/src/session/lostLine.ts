import type { QueuedLine } from './sessionRuntime.ts';
import type { SessionSnapshot } from './snapshotCore.ts';

/** The sender advances job.next when it queues a batch. Only a completed
 * transport write counts here. This display receipt never enters the reducer. */
export class LostLine {
  #epoch = -1;
  #job = -1;
  #start: number | null = null;
  #n = 0;

  written(item: QueuedLine): void {
    if (item.job === undefined || !item.emitted.job) return;
    this.#epoch = item.epoch;
    this.#job = item.emitted.job.id;
    this.#start = item.emitted.job.startedAt;
    this.#n = item.job + 1;
  }

  receipt(s: SessionSnapshot): SessionSnapshot {
    if (!s.overlays.includes('LOST') || !s.job || s.epoch !== this.#epoch ||
        s.job.id !== this.#job || s.job.startedAt !== this.#start) return s;
    return Object.freeze({ ...s, job: Object.freeze({ ...s.job, lastWrittenN: this.#n }) });
  }
}
