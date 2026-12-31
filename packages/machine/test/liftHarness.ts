/** A jobs session on a simulated board that may lift after Stop job: Z homed on its switch here, and the choice made. */
import { DEFAULT_TIMINGS, type JobState, type LiftBuild, type LiftChoice, type LiftSetting, type SessionConfig, type SessionEvent, type SessionIntent, type SessionState } from '../src/index.ts';
import { workspaceRuntime } from '../src/session/workspaceRuntime.ts';
import { JOBS_RELEASE_NO_FI, runUntil } from './jobHarness.ts';
import { BUILD_450_02, EN_450_02_APPROVED, probeHarness } from './probeHarness.ts';
import type { Harness } from './sessionHarness.ts';

/** The product's list is empty. This entry exists in tests only. */
export const TEST_BUILD: LiftBuild = Object.freeze({ hv: 8, fb: 450.09, fbs: null, worstMs: 400 });

const MANIFEST = { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map((b) => ({ ...b, fb: 450.09 })) };

export interface LiftBoardOptions {
  /** `null`: the product's own list. */
  readonly liftBuilds?: readonly LiftBuild[] | null;
  readonly home?: boolean;
  readonly choice?: LiftChoice | null;
}

export async function liftBoard({ liftBuilds = [TEST_BUILD], home = true, choice = 'automatic' }: LiftBoardOptions = {}): Promise<Harness> {
  const h = await probeHarness({
    device: { build: { ...BUILD_450_02, fb: 450.09 } },
    session: { release: JOBS_RELEASE_NO_FI, manifest: MANIFEST, ...(liftBuilds === null ? {} : { liftBuilds }) },
    eeprom: { xam: 1, yam: 1, zam: 1, aam: 0, xsx: 1, xsv: 1500, xtm: 200, ysx: 1, ysv: 1500, ytm: 200, zsn: 0, zsx: 1, zsv: 400, ztn: -20, ztm: 5 },
  });
  h.session.read(['x', 'y', 'z', 'a']);
  await h.run(500);
  if (home) {
    h.session.request({ intent: 'home', axes: ['z'] });
    await runUntil(h, () => h.session.state.notices.homedAxes?.includes('z') === true, 20_000);
    await h.run(500);
  }
  if (choice !== null) h.session.bindLift(liftSetting(h.session.state, choice, 1));
  return h;
}

export function liftSetting(s: SessionState, choice: LiftChoice, sequence: number, more: Partial<LiftSetting> = {}): LiftSetting {
  return { epoch: s.epoch, board: s.identity?.id ?? '', profile: 'mill', revision: 1, sequence, choice, ...more };
}

export const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

/** Follows the pure reducer from a state a real session reached, one event at a time. */
export class LiftDriver {
  readonly config: SessionConfig = { release: JOBS_RELEASE_NO_FI, manifest: MANIFEST, timings: DEFAULT_TIMINGS, liftBuilds: [TEST_BUILD] };
  state: SessionState;
  #at = 1_000_000;

  constructor(state: SessionState, patch: Partial<SessionState> = {}, job: Partial<JobState> = {}) {
    this.state = { ...state, ...patch, job: { ...(state.job as JobState), ...job } };
  }

  send(event: SessionEvent): this {
    this.state = workspaceRuntime.reduce(this.config, this.state, event).state;
    return this;
  }

  press(request: SessionIntent): this {
    return this.send({ type: 'intent', at: ++this.#at, request });
  }

  get lift() {
    return this.state.job?.lift;
  }
}
