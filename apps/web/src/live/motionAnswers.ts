import type { DeviceSafetyStore } from './deviceSafety.ts';

const prompts = ['C4', 'C24', 'C25', 'C26'] as const;
type Prompt = typeof prompts[number];
const accepted = new Set<Prompt>();
let device: DeviceSafetyStore | undefined;

const key = (id: Prompt): string => `ack.motion@${id}`;

/** Load from the same browser-only store as C1. Only an explicit true counts. */
export async function restoreMotionAnswers(store: DeviceSafetyStore): Promise<void> {
  device = store;
  accepted.clear();
  await Promise.all(prompts.map(async id => {
    if (await store.get(key(id)).catch(() => false) === true && device === store) accepted.add(id);
  }));
}

export function answered(id: Prompt): boolean {
  return accepted.has(id);
}

/** Only a confirmed dialog records an answer. A failed write leaves the next load asking again. */
export function remember(id: Prompt): void {
  accepted.add(id);
  void device?.set(key(id), true).catch(() => undefined);
}
