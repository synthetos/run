import { PROGRAMMED_STATE, type MachineCondition, type EnvelopeInput } from '../src/index.ts';

export const OK: MachineCondition = { hold: false, alarm: false, fault: false, connected: true, orphanedMotion: false, toolChange: false, jobEnded: false };
export const NOW = 100_000;

export function input(overrides: Partial<EnvelopeInput> = {}): EnvelopeInput {
  return {
    programmed: { feed: 1500, rpm: 18_000 },
    limits: { spindleMinRpm: 6000, spindleMaxRpm: 24_000, toolMaxRpm: 30_000, axisMaxFeed: 5000 },
    state: PROGRAMMED_STATE,
    condition: OK,
    now: NOW,
    ...overrides,
  };
}
