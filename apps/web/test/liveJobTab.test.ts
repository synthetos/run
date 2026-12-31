import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { describe, expect, it } from 'vitest';
import { feedLimitWindow, foldFeedLimit } from '@synthetos/machine';
import type { DockContext } from '../src/workspace/dock/dockTab.ts';
import { liveJobTab } from '../src/workspace/dock/tabs/liveJobTab.tsx';
import { readouts } from '../src/workspace/spindleReadout.ts';
import { job, liveModel, snap, view } from './jobFixtures.ts';

function render(model: DockContext['model']): string {
  const ctx = { model, advanced: false } as DockContext;
  return renderToString(h(liveJobTab.Pane, { ctx, active: true }));
}

describe('Live job dock', () => {
  it.each(['done', 'stopped', 'failed'] as const)('keeps elapsed time without a countdown after %s', phase => {
    const { model } = liveModel(snap({ job: job({ phase, startedAt: 1, endedAt: 9, remainingSeconds: 66 }) }));
    const html = render(model);
    expect(html).toContain('elapsed 4 s');
    expect(html).not.toContain('left (estimate)');
  });

  it('omits a line for a refused start', () => {
    const { model } = liveModel(snap({ job: job({ phase: 'failed', startedAt: 0, endedAt: 2 }) }));
    expect(render(model)).not.toContain('data-live="line"');
  });
  it.each(['stopped', 'failed'] as const)('uses the frozen line after a %s job despite a later board report', phase => {
    const { model } = liveModel(snap({ job: job({ phase, startedAt: 1, endedAt: 9, total: 115,
      stoppedAt: { n: 7, line: 12 }, executing: { n: 27, line: 32 }, acked: 27 }) }));
    expect(render(model)).toContain('File line 12 · 7 of 115');
  });

  it('shows an unknown stop when only later reports and answers are available', () => {
    const { model } = liveModel(snap({ job: job({ phase: 'stopped', startedAt: 1, endedAt: 9,
      stoppedAt: null, executing: { n: 27, line: 32 }, acked: 27 }) }));
    expect(render(model)).toContain('No line reported');
  });
  it('distinguishes a missing connection from a connected board with no running job', () => {
    expect(render(null)).toContain('Connect to see live job data.');
    const { model } = liveModel(snap({ live: {}, classification: null }));
    const html = render(model);
    expect(html).toContain('No line reported');
    expect(html).toContain('data-live="feed">Unknown<');
    expect(html).toContain('No job is running.');
    expect(html).not.toContain('planner-gauge');
    expect(html).not.toContain('job-time');
    model.live.value = view(snap({ live: { line: 7, qr: 4 }, classification: null }), false);
    expect(render(model)).toContain('Running jobs is not enabled in this build.');
    expect(render(model)).toContain('Line 7 reported');
    expect(render(model)).toContain('data-live="qr">4<');
  });

  it('shows the feed as the strip does', () => {
    const { model } = liveModel(snap());
    for (const live of [{ vel: 800 }, { vel: 800, feed: 900 }, { feed: 900 }, {}]) {
      const now = view(snap({ live }));
      model.live.value = now;
      const strip = readouts(now, null).find(r => r.label === 'Feed')!.value;
      expect(render(model)).toContain(`data-live="feed">${strip}<`);
    }
  });

  it('plots actual and programmed samples independently on the same 60-second scale', () => {
    const { model } = liveModel(snap());
    const point = { line: null, stat: null, qr: null };
    model.live.value = { ...model.live.value, now: 60_000, samples: [
      { ...point, t: 0, feed: 100, vel: null },
      { ...point, t: 30_000, feed: null, vel: 25 },
      { ...point, t: 60_000, feed: 50, vel: 0 },
    ] };
    const html = render(model);
    expect(html).toContain('class="prog" points="0.0,4.0 300.0,36.0"');
    expect(html).toContain('class="act" points="150.0,52.0 300.0,68.0"');
  });

});

describe('Live job event log', () => {
  it('limits events to the newest 30 and keeps queue warnings separate from the log', () => {
    const events = Array.from({ length: 32 }, (_, t) => ({ t, kind: 'info' as const, text: 'Pause: feedhold sent.', line: t }));
    const { model } = liveModel(snap({
      job: job({ startedAt: 0, phase: 'running', events, acked: 1, queuedBoundMm: 2.7 }),
      live: { machineClass: 'running', qr: 32, vel: 1 }, overlays: ['READ_ONLY'],
    }));
    const html = render(model);
    expect(html).toContain('1 of 2 lines answered');
    expect(html).toContain('Job running · elapsed 4 s');
    expect(html).toContain('data-starving="true"');
    expect(html).not.toContain('at most 3 mm');
    expect(html).toContain('Observational: the planner ran out of motion');
    expect(html).not.toContain('left (estimate)');
    expect(html.match(/data-event="info"/g)).toHaveLength(30);
    expect(html.indexOf('line 31<')).toBeLessThan(html.indexOf('line 30<'));
    expect(html).not.toContain('line 1<');
    expect(html).toContain('Pause sent.');
    expect(html).toContain('Read only: Run watches');
    expect(html).toContain('Nothing is queued on the board.');
    expect(events[0]?.line).toBe(0);
  });

  it('switches from live shares to the summary only after completion', () => {
    const feedLimit = foldFeedLimit(feedLimitWindow(2), 'fs', { v: 1, e: 1, q: 1, c: [1000, 10, 0, 900, 0, 0], ct: 1000, cd: 5 }, false);
    const running = job({ startedAt: 0, phase: 'running', feedLimit });
    const { model } = liveModel(snap({ job: running }));
    expect(render(model)).toContain('data-feed-state="live"');
    expect(render(model)).toContain('data-feed="shares"');
    model.live.value = view(snap({ job: { ...running, phase: 'done', endedAt: 5 } }));
    const html = render(model);
    expect(html).toContain('data-feed-state="summary"');
    expect(html).toContain('data-feed="summary"');
    expect(html).not.toContain('data-feed="shares"');
  });
});
