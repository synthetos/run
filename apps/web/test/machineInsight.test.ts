import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { MachineInsight } from '../src/workspace/insight/MachineInsight.ts';
import { withJobTools, job, liveModel, snap, type Snapshot } from './jobFixtures.ts';

function draw(snapshot: Snapshot): string {
  const { model } = liveModel(snapshot);
  const live = model.live.value;
  const message = {
    ...live.message,
    dro: { units: 'in', machineSource: { ageMs: 100 } },
    lag: { amberMs: 250, redMs: 500 },
  } as typeof live.message;
  model.live.value = { ...live, message, now: 1200, receivedAt: 1000 };
  return renderToString(h(MachineInsight, { model, fileTool: 1 }));
}

it('hides the block without a connected board', () => {
  expect(renderToString(h(MachineInsight, { model: null }))).toBe('');
  expect(draw(snap({ base: 'NOT_CONNECTED' }))).toBe('');
});

it('shows report age, converts feed and uses the active file tool and single speed', () => {
  withJobTools();
  const active = job({ phase: 'running', startedAt: 1 });
  const html = draw(snap({
    live: { qr: 30, feed: 10, spc: 1 },
    job: { ...active, report: { ...active.report, speeds: [12000] } },
  }));
  expect(html).toContain('Lagging · 0.30 s');
  expect(html).toContain('⚠ Starving');
  expect(html).toContain('254 mm/min');
  expect(html).toContain('· from the file');
  expect(html).toContain('12,000 rpm (from the file)');
  expect(html).toMatchSnapshot();
});

it('respects live tool and spindle state and drops the file tool after the job', () => {
  const live = { tool: 0, srList: ['tool'], spe: 0, spc: 1, sps: 12000 };
  const html = draw(snap({ live, job: job({ startedAt: 1 }) }));
  expect(html).toContain('No tool chosen (T0).');
  expect(html).toContain('>Off<');
  const ended = job({ startedAt: 1, endedAt: 2 });
  expect(draw(snap({ live: {}, job: ended }))).not.toContain('data-insight-row="tool"');
});
