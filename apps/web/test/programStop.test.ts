/** A program stop (M0, M1) on the Job page and the strip: the notes of the bench run of 2026-12-31 (O-1, O-3, O-4). */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { describe, expect, it, vi } from 'vitest';
import { fileFacts } from '../src/gcode-worker/fileFacts.ts';
import type { StopBarView } from '../src/shell/SafetyBar.tsx';
import { MachineStrip } from '../src/workspace/MachineStrip.ts';
import type { LiveActions } from '../src/workspace/model.ts';
import { resumeAction } from '../src/workspace/resumeAction.ts';
import { stripStatus } from '../src/workspace/status.ts';
import { JobStatus } from '../src/workspace/views/JobStatusCard.ts';
import { job, liveModel, snap, view } from './jobFixtures.ts';

const MESSAGE = 'Program stop at line 43: the spindle and coolant may still be running.';
const stopped = () => snap({ live: { machineClass: 'programStop', stat: 3, hold: 6, vel: 0, spe: 1 }, job: job({ phase: 'programStop', startedAt: 1, message: MESSAGE, executing: { n: 43, line: 43 }, total: 47 }) });
const HELD: StopBarView = { available: true, prominent: true, band: 'held', outcome: null };

describe('O-1: the spindle warning is said once, on the card', () => {
  it('the job status names the stop and its line, without the warning', () => {
    const html = renderToString(h(JobStatus, { model: liveModel(stopped()).model }));
    expect(html).toContain('Program stop');
    expect(html).toContain('file line 43');
    expect(html).not.toContain('may still be running');
  });

  it('the strip keeps its state word and Resume, and never says feedhold there', () => {
    const strip = (stop: StopBarView) => renderToString(h(MachineStrip, { status: stripStatus(view(stopped()), null), stop, stopWarningShown: true, previousSession: false, onResume: () => {} }));
    const html = strip({ ...HELD, programStop: true });
    expect(html).toContain('Paused · spindle still on');
    expect(html).toContain('data-machine-control="resume"');
    expect(html).not.toMatch(/feedhold does not|data-safety="W30"|data-safety="W10"/);
    expect(strip(HELD)).toMatch(/data-safety="W30"/);
    // No words stand there, so the values stay, the stop's own line among them (O-2). A Pause's words take their place.
    expect(html).toContain('data-readout="Job"');
    expect(html).toContain('file line 43');
    expect(strip(HELD)).not.toContain('data-readout');
  });

  it('while the card is out of sight the strip has W30 and W10 beside Resume, also with only the coolant on (JR-1)', () => {
    for (const live of [{ spe: 1 }, { spe: 0, cof: 1 }, {}]) {
      const s = snap({ live: { machineClass: 'programStop', stat: 3, hold: 6, vel: 0, ...live }, job: job({ phase: 'programStop', startedAt: 1 }) });
      const strip = (stop: StopBarView) => renderToString(h(MachineStrip, { status: stripStatus(view(s), null), stop, previousSession: false, onResume: () => {} }));
      const html = strip({ ...HELD, programStop: true });
      expect(html).toContain('data-safety="W30"');
      expect(html).toContain('data-safety="W10"');
      expect(html).toContain('data-machine-control="resume"');
      expect(html).not.toContain('data-readout');
      // Proved off, there is nothing to warn of.
      const off = strip({ ...HELD, programStop: true, outputsOff: true });
      expect(off).not.toMatch(/data-safety="W30"|data-safety="W10"/);
      expect(off).toContain('data-machine-control="resume"');
    }
  });
});

it('"Next" names the first stop ahead: a program stop before a tool change comes first (JR-4)', () => {
  const facts = fileFacts(new TextEncoder().encode(['G21', 'G1 X1 F100', '(M0)', 'M1', 'G1 X2', 'M0', 'G1 X3', 'M60', 'T2 M6', 'G1 X4', 'M30'].join('\n')));
  const next = (line: number) => {
    const s = snap({ job: job({ phase: 'running', startedAt: 1, executing: { n: line, line }, total: 11 }) });
    return /<dt>Next<\/dt><dd>([^<]*)</.exec(renderToString(h(JobStatus, { model: liveModel(s).model, facts })))?.[1];
  };
  // M1 stops nothing: the board skips it, or Run leaves it out.
  expect(next(2)).toBe('Program stop, line 6');
  expect(next(6)).toBe('Program stop, line 8');
  expect(next(8)).toBe('Tool change to T2, line 9');
  expect(next(9)).toBeUndefined();
});

it('O-3: the strip never says "Machine idle" while a running job owns the machine', () => {
  const title = (phase: string, live: Record<string, unknown>) => stripStatus(view(snap({ live, job: job({ phase: phase as never, startedAt: 1 }) })), null);
  for (const phase of ['running', 'draining', 'ending', 'resuming']) {
    for (const live of [{ machineClass: 'programStop', stat: 3, hold: 6, vel: 0 }, { machineClass: 'idle', stat: 1, hold: 0, vel: 0 }]) {
      expect(title(phase, live)).toMatchObject({ title: 'Running', tone: 'run' });
    }
  }
  expect(title('outputsOff', { machineClass: 'programStop', hold: 0, vel: 0 }).title).toBe('Tool change');
  expect(title('done', { machineClass: 'end', hold: 0, vel: 0 }).title).toBe('Machine idle');
});

it('O-4: Resume of the strip is the job\'s own Resume at a program stop', () => {
  const { model } = liveModel(stopped());
  const send = vi.fn(async () => null);
  model.actions.value = { job: send } as unknown as LiveActions;
  resumeAction(model)?.();
  expect(send).toHaveBeenCalledWith({ op: 'resume', skip: false, spindleRestart: false });
});
