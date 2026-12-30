/**
 * The 3D view's frame budget (render-budget, 2026-11-10): on demand, capped during a job, light on a software or
 * slow renderer, with the frame cost measured to a task after the frame.
 */
import { describe, expect, it } from 'vitest';
import { FrameBudget, JOB_FPS, LIGHT_IDLE_FPS, LIGHT_JOB_FPS, SCALES, SLOW_FRAME_MS, type BudgetState, type FrameClock } from '../src/preview/frameBudget.ts';
import { isSoftwareRenderer, rendererName } from '../src/preview/rendererKind.ts';
import { lightText } from '../src/preview/Preview3D.tsx';

/** A hand-driven clock: frames, timers and after-frame tasks run only when the test says. */
function fakeClock(): FrameClock & { t: number; frames: (() => void)[]; after: (() => void)[]; timers: { at: number; cb: () => void }[]; advance(ms: number): void; runFrame(costMs?: number): void; disposed: boolean } {
  const c = {
    t: 0,
    frames: [] as (() => void)[],
    after: [] as (() => void)[],
    timers: [] as { at: number; cb: () => void }[],
    disposed: false,
    now: () => c.t,
    frame: (cb: () => void) => { c.frames.push(cb); },
    setTimeout: (cb: () => void, ms: number) => { const t = { at: c.t + ms, cb }; c.timers.push(t); return t; },
    clearTimeout: (h: unknown) => { c.timers = c.timers.filter((t) => t !== h); },
    afterFrame: (cb: () => void) => { c.after.push(cb); },
    dispose: () => { c.disposed = true; },
    advance(ms: number) {
      c.t += ms;
      for (const t of c.timers.filter((x) => x.at <= c.t)) { c.timers = c.timers.filter((x) => x !== t); t.cb(); }
    },
    /** Runs the queued frame, the frame costing `costMs` (the clock moves on), then its after-frame task. */
    runFrame(costMs = 5) {
      const f = c.frames.shift();
      if (f === undefined) throw new Error('no frame queued');
      f();
      c.t += costMs;
      c.after.shift()?.();
    },
  };
  return c;
}

describe('FrameBudget', () => {
  it('draws only when asked: nothing queued while idle, many asks draw once, with the latest draw', () => {
    const clock = fakeClock();
    const budget = new FrameBudget(clock, { software: false });
    expect(clock.frames).toHaveLength(0);
    clock.advance(10_000);
    expect(clock.frames).toHaveLength(0);
    const drawn: string[] = [];
    budget.requestFrame(() => drawn.push('a'));
    budget.requestFrame(() => drawn.push('b'));
    budget.requestFrame(() => drawn.push('c'));
    expect(clock.frames).toHaveLength(1);
    clock.runFrame();
    expect(drawn).toEqual(['c']);
    expect(budget.drawn).toBe(1);
    expect(clock.frames).toHaveLength(0);
    // Idle and not light: the next ask draws at the next frame.
    budget.requestFrame(() => drawn.push('d'));
    expect(clock.frames).toHaveLength(1);
    expect(budget.intervalMs).toBe(0);
  });

  it(`caps a running job at ${JOB_FPS} fps: an ask right after a frame waits for the interval`, () => {
    const clock = fakeClock();
    const budget = new FrameBudget(clock, { software: false });
    budget.setJobRunning(true);
    expect(budget.intervalMs).toBeCloseTo(1000 / JOB_FPS);
    budget.requestFrame(() => {});
    clock.runFrame(5);
    budget.requestFrame(() => {});
    expect(clock.frames).toHaveLength(0);
    clock.advance(1000 / JOB_FPS - 5 - 1);
    expect(clock.frames).toHaveLength(0);
    clock.advance(1);
    expect(clock.frames).toHaveLength(1);
    budget.setJobRunning(false);
    expect(budget.intervalMs).toBe(0);
  });

  it(`a software renderer starts light: ${LIGHT_JOB_FPS} fps in a job, ${LIGHT_IDLE_FPS} fps otherwise, half resolution`, () => {
    const clock = fakeClock();
    const budget = new FrameBudget(clock, { software: true });
    expect(budget.state).toEqual({ light: 'software', scale: SCALES[1], costMs: null });
    expect(budget.intervalMs).toBe(1000 / LIGHT_IDLE_FPS);
    budget.setJobRunning(true);
    expect(budget.intervalMs).toBe(1000 / LIGHT_JOB_FPS);
  });
});

function stream(software = false) {
  const clock = fakeClock();
  let period = 0;
  clock.visiblePeriod = () => period;
  const seen: BudgetState[] = [];
  const budget = new FrameBudget(clock, { software, onChange: (s) => seen.push(s) });
  function draw(count: number, cost: number, gap = 0) {
    for (let i = 0; i < count; i++) {
      clock.advance(gap);
      budget.requestFrame(() => {});
      clock.advance(Math.max(0, (clock.timers[0]?.at ?? clock.t) - clock.t));
      clock.runFrame(cost);
    }
  }
  return { budget, clock, seen, draw, switchTab: () => period++ };
}

describe('FrameBudget: slow frames and recovery', () => {
  it('ignores startup, short stalls and isolated expensive redraws', () => {
    const { budget, draw } = stream();
    draw(3, 160);
    draw(16, SLOW_FRAME_MS + 10);
    draw(1, 8);
    draw(2, 90, 5000);
    expect(budget.state.light).toBeNull();
  });

  it('starts a fresh warm-up on resize, geometry change and return to visible', () => {
    const { budget, draw, switchTab } = stream();
    draw(3, 5);
    for (const change of [() => budget.warmUp(), switchTab]) {
      draw(12, 100);
      expect(budget.state.light).toBeNull();
      change();
      draw(3, 180);
      expect(budget.state.light).toBeNull();
    }
    draw(20, 100);
    expect(budget.state.light).toBe('slow');
  });

  it('ignores delayed measurements from before a new upload', () => {
    const { budget, draw, clock } = stream();
    draw(3, 5);
    for (let i = 0; i < 8; i++) {
      budget.requestFrame(() => {});
      clock.frames.shift()!();
      clock.advance(250);
    }
    budget.warmUp();
    for (const post of clock.after.splice(0)) post();
    expect(budget.state.light).toBeNull();
  });

  it('steps down on sustained slowness and recovers one step at a time after longer fast runs', () => {
    const { budget, draw, seen, clock } = stream();
    draw(100, 80);
    expect(seen.map(s => s.scale)).toEqual(SCALES.slice(1));
    expect(budget.state).toMatchObject({ light: 'slow', scale: 0.25, costMs: 80 });
    draw(25, 8);
    draw(60, 35);
    expect(budget.state.scale).toBe(0.25);
    draw(130, 8);
    expect(seen.map(s => s.scale)).toEqual([0.5, 0.35, 0.25, 0.35, 0.5, 1]);
    expect(lightText(budget.state)).toBeNull();
    expect(budget.intervalMs).toBe(0);
    expect(clock.frames).toHaveLength(0);
  });

  it('keeps software light even after fast frames and still cuts costly software frames immediately', () => {
    const { budget, draw } = stream(true);
    budget.setJobRunning(true);
    draw(2, 700);
    expect(budget.state.scale).toBe(0.35);
    draw(40, 5);
    expect(budget.state.light).toBe('software');
    expect(budget.intervalMs).toBe(1000 / LIGHT_JOB_FPS);
  });
});

describe('slow and fill-bound renderers', () => {
  it.each([true, false])('counts sparse 1.2 s frames, job %s', job => {
    const { budget, clock, draw } = stream();
    budget.setJobRunning(job);
    draw(1, 1200);
    draw(1, 1200, 1300);
    expect(clock.t).toBe(3700);
    expect(budget.state.light).toBe('slow');
  });

  it('protects an unnamed software renderer even through repeated warm-ups', () => {
    const { budget, clock, draw } = stream();
    budget.setJobRunning(true);
    draw(1, 700);
    budget.warmUp();
    draw(1, 700);
    expect(budget.state.scale).toBe(0.5);
    expect(clock.t).toBe(1400);
  });

  it.each([60, 72])('backs off and retires unsuccessful full-resolution retries at %i ms', cost => {
    const { budget, draw, clock, seen } = stream();
    const retries: number[] = [];
    budget.setJobRunning(cost === 60);
    while (clock.t < 120_000) {
      const before = budget.state.scale;
      const ms = cost * before ** 2;
      draw(1, ms, cost === 60 ? 250 - ms : 0);
      if (before < 1 && budget.state.scale === 1) retries.push(clock.t);
    }
    expect(retries).toHaveLength(3);
    expect(retries[1]! - retries[0]!).toBeGreaterThan(6000);
    expect(retries[2]! - retries[1]!).toBeGreaterThan(12000);
    expect(seen.map(s => s.scale)).toEqual([0.5, 1, 0.5, 1, 0.5, 1, 0.5]);
  });
});

describe('FrameBudget: job pacing', () => {
  it('retains the job cap through a slow spell and a recovery without any idle polling', () => {
    const { budget, draw, clock } = stream();
    budget.setJobRunning(true);
    draw(24, 85);
    expect(budget.intervalMs).toBe(1000 / LIGHT_JOB_FPS);
    draw(50, 10);
    expect(budget.state.light).toBeNull();
    expect(budget.intervalMs).toBeCloseTo(1000 / JOB_FPS);
    expect(clock.timers).toHaveLength(0);
    expect(clock.frames).toHaveLength(0);
  });

  it('dispose drops a waiting frame and releases the clock', () => {
    const clock = fakeClock();
    const budget = new FrameBudget(clock, { software: true });
    budget.setJobRunning(true);
    let drawn = 0;
    budget.requestFrame(() => drawn++);
    clock.runFrame();
    budget.requestFrame(() => drawn++);
    expect(clock.timers).toHaveLength(1);
    budget.dispose();
    expect(clock.timers).toHaveLength(0);
    expect(clock.disposed).toBe(true);
    clock.advance(10_000);
    expect(clock.frames).toHaveLength(0);
    expect(drawn).toBe(1);
  });
});

describe('the renderer kind and the light chip', () => {
  it('names the software renderers, and reads the unmasked name where the browser gives it', () => {
    for (const n of ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0)), SwiftShader driver)', 'llvmpipe (LLVM 15.0.7, 256 bits)', 'Microsoft Basic Render Driver']) expect(isSoftwareRenderer(n), n).toBe(true);
    for (const n of ['ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)', 'NVIDIA GeForce RTX 3060/PCIe/SSE2', '']) expect(isSoftwareRenderer(n), n).toBe(false);
    const gl = { RENDERER: 1, getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 2 }), getParameter: (p: number) => (p === 2 ? 'SwiftShader' : 'WebKit WebGL') };
    expect(rendererName(gl as never)).toBe('SwiftShader');
    expect(rendererName({ ...gl, getExtension: () => null } as never)).toBe('WebKit WebGL');
    expect(rendererName({ ...gl, getExtension: () => { throw new Error('lost'); } } as never)).toBe('');
  });

  it('the chip says why, and nothing when the view is not light', () => {
    expect(lightText(null)).toBeNull();
    expect(lightText({ light: null, scale: 1, costMs: 4 })).toBeNull();
    expect(lightText({ light: 'software', scale: 0.5, costMs: null })).toBe('Light preview: this computer has no 3D acceleration');
    expect(lightText({ light: 'slow', scale: 0.5, costMs: 80 })).toBe('Light preview: 3D drawing is slow on this computer');
  });
});

it('a disposed budget ignores a new redraw request', () => {
  const clock = fakeClock();
  const budget = new FrameBudget(clock, { software: false });
  budget.dispose();
  budget.requestFrame(() => { throw new Error('draw after dispose'); });
  expect(clock.frames).toHaveLength(0);
});

describe('mixed frame costs and expiring retry penalties', () => {
  it('cuts back after two blocking frames separated by one cheap frame, including during warm-up', () => {
    const { budget, draw } = stream();
    draw(1, 700);
    draw(1, 30);
    expect(budget.state.light).toBeNull();
    draw(1, 700);
    expect(budget.state.scale).toBe(0.5);
  });

  it('steps down for sustained alternating delays but ignores widely isolated spikes', () => {
    const { budget, draw } = stream();
    for (let i = 0; i < 20; i++) { draw(1, 60); draw(94, 10); }
    expect(budget.state.light).toBeNull();
    for (let i = 0; i < 18; i++) { draw(1, 85); draw(1, 12); }
    expect(budget.state.light).toBe('slow');
  });

  it.each([[300, false], [300, true], [120, true]] as const)('cuts back when %i/10/10 ms dominates drawing time (job %s)', (cost, job) => {
    const { budget, draw, clock } = stream();
    budget.setJobRunning(job);
    while (clock.t < 4000 && !budget.state.light) {
      draw(1, cost);
      draw(2, 10, 7);
    }
    expect(budget.state.light).toBe('slow');
  });

  it('cuts back at 1250 ms of slow time even with only two costly draws, but ignores one late task', () => {
    const { budget, draw } = stream();
    budget.setJobRunning(true);
    draw(3, 10);
    draw(1, 1300);
    expect(budget.state.light).toBeNull();
    draw(2, 10, 1100);
    draw(1, 625);
    draw(2, 10);
    expect(budget.state.light).toBeNull();
    draw(1, 625);
    expect(budget.state.light).toBe('slow');
  });

  it.each([60, 4])('steps down for 300/10/10 ms job frames requested at %i Hz with display pacing', hz => {
    const { budget, clock } = stream();
    budget.setJobRunning(true);
    let next = 0;
    while (clock.t < 5000 && !budget.state.light) {
      if (clock.t >= next) {
        budget.requestFrame(() => {});
        next += 1000 / hz;
      }
      // A timer expiring between refreshes still waits for the next animation frame.
      clock.advance(17);
      if (clock.frames.length) clock.runFrame(budget.drawn % 3 === 0 ? 300 : 10);
    }
    expect(budget.state.light).toBe('slow');
  });

  it('keeps full resolution when the same number of long frames uses a minority of drawing time', () => {
    const { budget, draw } = stream();
    for (let i = 0; i < 50; i++) { draw(1, 60); draw(2, 40); }
    expect(budget.state.light).toBeNull();
  });

  it('allows a fresh trial after five minutes without another failed upgrade, only on fresh fast frames', () => {
    const { budget, draw, clock } = stream();
    draw(2, 300);
    for (let attempt = 0; attempt < 3; attempt++) {
      draw(140, 10);
      expect(budget.state.scale).toBe(1);
      draw(2, 300);
    }
    draw(180, 10);
    expect(budget.state.scale).toBe(0.5);
    clock.advance(300_000);
    expect(clock.frames).toHaveLength(0);
    draw(3, 10);
    expect(budget.state.scale).toBe(0.5);
    draw(35, 10);
    expect(budget.state.scale).toBe(1);
  });
});

it('tries only once after a cooldown and doubles the next wait when that upgrade fails', () => {
  const { budget, draw, clock } = stream();
  budget.setJobRunning(true);
  const upgrades: number[] = [];
  while (clock.t < 30 * 60_000) {
    const before = budget.state.scale;
    draw(1, before === 1 ? 60 : 15);
    if (before < 1 && budget.state.scale === 1) upgrades.push(clock.t);
  }
  // Three initial attempts, then one each after five and ten minutes.
  // The next trial must wait a further twenty minutes.
  expect(upgrades).toHaveLength(5);
  expect(upgrades[3]! - upgrades[2]!).toBeGreaterThanOrEqual(300_000);
  expect(upgrades[4]! - upgrades[3]!).toBeGreaterThanOrEqual(600_000);
});
