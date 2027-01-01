/**
 * The id of one press of Stop job. It carries the time of the press, so a worker can tell a fresh request of another tab
 * from a late one (SAFETY §4.4a Safe Z). The time is part of the id, not a key of its own: a tab that still runs an older
 * Run would refuse a message with a new key, and with it the stop.
 */
import type { StopSource } from '@synthetos/machine';
import type { StopRequest } from './stopChannel.ts';

const PRESS = /^s\.[A-Za-z0-9-]{1,40}\.(\d{13})$/;

/** This computer's clock, the same in every tab and worker, ms. */
export function tabClock(): number {
  return performance.timeOrigin + performance.now();
}

export function pressId(id: string, at: number): string {
  return `s.${id.slice(0, 40)}.${Math.floor(at)}`;
}

/** What a request says about its press; undefined when it says nothing: that stop is never followed by a lift. */
export function pressSource({ id, action }: StopRequest, now: number): StopSource | undefined {
  const at = action === 'stopJob' ? PRESS.exec(id)?.[1] : undefined;
  return at === undefined ? undefined : { origin: { tabAgeMs: now - Number(at) }, press: id };
}
