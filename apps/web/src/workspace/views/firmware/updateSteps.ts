const steps: Readonly<Record<string, number>> = {
  authorizing: 1, entering: 1, enter: 1, identify: 1, backup: 1, saving: 1,
  write: 2, verify: 3, final: 3, crc: 3, exit: 4, reconnecting: 4,
};

export function stepOf(phase: string): number | null {
  return steps[phase] ?? null;
}

export function fills({ phase, done, of }: { phase: string; done: number; of: number }): number[] {
  const current = stepOf(phase);
  const fraction = of > 0 ? Math.max(0, Math.min(1, done / of)) : 0;
  return [1, 2, 3, 4].map(i => i === current ? fraction : i < (current ?? 0) ? 1 : 0);
}

export interface Sample { at: number; done: number; of: number }

export function timeLeft(samples: readonly Sample[]): number | null {
  const start = samples[0];
  const end = samples.at(-1);
  if (!start || !end || start.of !== end.of || end.at <= start.at || end.done - start.done < 10) return null;
  const remaining = (end.of - end.done) * (end.at - start.at) / (end.done - start.done);
  const seconds = Math.round(remaining / 10_000) * 10;
  return seconds > 0 ? seconds : null;
}
