/**
 * Every override press counts (bench 201, P1-5): a press starts from the newest value asked for, not from the last
 * one the board confirmed. The readout stays the board's own; this only picks the number to ask for next.
 */
import type { SnapshotMessage } from '../../machine-worker/rpc.ts';

export type Channel = 'feed' | 'spindle';
type Overrides = SnapshotMessage['snapshot']['overrides'];

/** The board's values are read once a second: an older request that they do not show is no longer the newest word. */
const FORGET_MS = 2500;

export function nextOverride(value: number, step: number): number {
  return Math.max(10, Math.min(150, Math.round((value + step) / 10) * 10));
}

export class OverridePresses {
  readonly #asked = new Map<Channel, { readonly percent: number; readonly at: number }>();

  /** The percent to ask for: `step` from the newest request, or 100 (`step` null). */
  press(channel: Channel, step: number | null, view: Overrides, now: number): number {
    const percent = step === null ? 100 : nextOverride(this.#newest(channel, view, now), step);
    this.#asked.set(channel, { percent, at: now });
    return percent;
  }

  /** The request was refused: the next press starts from the board's value again. */
  refused(channel: Channel): void {
    this.#asked.delete(channel);
  }

  #newest(channel: Channel, view: Overrides, now: number): number {
    const confirmed = view?.[channel].requested ?? 100;
    const asked = this.#asked.get(channel);
    if (asked === undefined || view?.error || (!view?.busy && now - asked.at > FORGET_MS)) return confirmed;
    return asked.percent;
  }
}
