/**
 * T-S147: where no lift is offered, a stop is what it was before the lift existed. Every byte of a stop, with the
 * millisecond it was written at, recorded with the approved stop and zero reads, without the phone and lift changes.
 */
import { describe, expect, it } from 'vitest';
import type { SessionIntent } from '../src/index.ts';
import { runUntil, start, writes, zigzag } from './jobHarness.ts';
import { liftBoard, type LiftBoardOptions } from './liftHarness.ts';
import type { Harness } from './sessionHarness.ts';

type Press = Extract<SessionIntent, { intent: 'stopJob' | 'feedhold' | 'spindleOffNow' }>;
const STOP: Press = { intent: 'stopJob', origin: 'page' };
const PAUSE: Press = { intent: 'feedhold' };

const JOBS: Readonly<Record<string, { readonly text: string; readonly pause?: boolean; readonly press: readonly Press[] }>> = {
  'while the file runs': { text: zigzag(60), press: [STOP] },
  'after a full Pause': { text: zigzag(60), pause: true, press: [STOP] },
  'in inches': { text: zigzag(60, [], 1).replace('G21', 'G20').replaceAll('F3000', 'F100'), press: [STOP] },
  'pressed twice': { text: zigzag(60), press: [STOP, STOP] },
  'then Pause': { text: zigzag(60), press: [STOP, PAUSE] },
  'Spindle off': { text: zigzag(60), press: [{ intent: 'spindleOffNow' }] },
};

/** Every write from the first press on, "ms bytes", and when the job read as stopped. */
async function record(h: Harness, { text, pause = false, press }: (typeof JOBS)[string]): Promise<string[]> {
  await start(h, text);
  await runUntil(h, () => h.session.state.job?.phase === 'running');
  await h.run(500);
  if (pause) {
    h.session.request(PAUSE);
    await runUntil(h, () => h.session.state.job?.phase === 'paused');
    await h.run(1000);
  }
  const from = h.clock.now();
  let seen = writes(h).length;
  let stopped = false;
  const out: string[] = [];
  for (const one of press) h.session.request(one);
  for (let ms = 0; ms < 3000; ms++) {
    await h.run(ms === 0 ? 0 : 1);
    const all = writes(h);
    for (; seen < all.length; seen++) out.push(`${h.clock.now() - from} ${all[seen]}`);
    if (!stopped && h.session.state.job?.phase === 'stopped') {
      stopped = true;
      out.push(`${h.clock.now() - from} stopped: ${h.session.state.job.message}`);
    }
  }
  expect(stopped).toBe(true);
  return out;
}

const NO_LIFT: Readonly<Record<string, LiftBoardOptions>> = {
  'with Off': { choice: 'off' },
  'on a board not on the list': { liftBuilds: null },
};

describe.each(Object.keys(JOBS))('a stop %s', (name) => {
  it.each(Object.keys(NO_LIFT))('%s: the same bytes at the same time as before', async (why) => {
    const h = await liftBoard(NO_LIFT[why]);
    expect((await record(h, JOBS[name]!)).join('\n')).toMatchSnapshot();
  });
});
