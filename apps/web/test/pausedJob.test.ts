/**
 * A paused job (first-time walk 2026-11-08, S3 and B2):
 * - the strip never calls a held machine "Machine idle": "Paused · spindle still on" (or "Paused"), in the hold tone;
 * - the Run card puts Resume at the top, under the phase, with the spindle's state, and it sends the same
 *   session request as the strip's Resume; there is one Resume in the card.
 * A stopped job (S7): the card holds the line and progress where the job stopped, and the bar says Stopped.
 */
import { describe, expect, it } from 'vitest';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { renderToString } from 'preact-render-to-string';
import { STOP_TEXT } from '@synthetos/safety';
import { stripStatus } from '../src/workspace/status.ts';
import { JobStatus } from '../src/workspace/views/JobViews.ts';
import { all, byAttr, one, root, text, type El } from './tree.ts';
import { job, liveModel, snap, view } from './jobFixtures.ts';

/** A live view with the DRO the strip reads its units from. */
function withDro(s: ReturnType<typeof snap>): ReturnType<typeof view> {
  const v = view(s);
  return { ...v, message: { ...(v.message as object), dro: { units: 'mm', axes: [] } } as unknown as typeof v.message };
}

const HELD = { stat: 6, hold: 4, vel: 0, qr: 30, home: 1, pos: {}, mpo: {}, machineClass: 'held' };

describe('a held machine in the strip (S3)', () => {
  it('says Paused · spindle still on when the board reports the spindle on, in the hold tone', () => {
    const s = stripStatus(withDro(snap({ base: 'HELD', live: { ...HELD, spe: 1 }, job: job({ phase: 'paused', startedAt: 0 }) })), 'My X-Carve');
    expect(s.title).toBe(STOP_TEXT.pausedSpindleOn);
    expect(s.tone).toBe('hold');
  });
  it('says Paused with the spindle off, never Machine idle', () => {
    const s = stripStatus(withDro(snap({ base: 'HELD', live: { ...HELD, spe: 0 } })), null);
    expect(s.title).toBe(STOP_TEXT.paused);
    expect(s.title).not.toBe('Machine idle');
  });
});

describe('Resume at the top of the paused job card (B2)', () => {
  const paused = snap({ base: 'HELD', live: { ...HELD, spe: 1 }, job: job({ phase: 'paused', message: STOP_TEXT.pausedSpindleOn, startedAt: 0, sent: 1, acked: 1, executing: { n: 1, line: 1 } }) });

  async function resumeCard(reply: string | null, s = paused) {
    const { model, job: send } = liveModel(s);
    send.mockResolvedValue(reply);
    const host = { childNodes: [] } as unknown as HTMLElement;
    let tree!: El;
    function Probe() {
      tree = root(h(JobStatus, { model, onPause: () => undefined, onStopJob: () => undefined }));
      return null;
    }
    try {
      await act(() => { render(h(Probe, {}), host); });
      const before = tree;
      await act(async () => {
        await (one(tree, byAttr('data-machine-control', 'resume')).props['onClick'] as () => Promise<void>)();
      });
      return { before, after: tree, send };
    } finally {
      await act(() => { render(null, host); });
    }
  }

  it('shows one Resume, before the progress bar, with the spindle state, and sends the session resume', async () => {
    const { before: tree, send: jobFn } = await resumeCard(null);
    const grid = one(tree, (e) => e.props['class'] === 'job-status-grid');
    const kids = grid.children.filter((c): c is El => typeof c !== 'string');
    const rowAt = kids.findIndex((c) => c.props['data-job'] === 'resume-row');
    const barAt = kids.findIndex((c) => c.props['role'] === 'progressbar');
    expect(rowAt).toBeGreaterThan(-1);
    expect(rowAt).toBeLessThan(barAt);
    expect(text(kids[rowAt] as El)).toContain(STOP_TEXT.pausedSpindleOn);
    expect(all(tree, byAttr('data-job', 'message'))).toHaveLength(0);
    const resumes = all(tree, byAttr('data-machine-control', 'resume'));
    expect(resumes).toHaveLength(1);
    expect(jobFn).toHaveBeenCalledWith({ op: 'resume', skip: false, spindleRestart: false });
  });

  it('shows the returned Resume refusal in the job message without retrying', async () => {
    const { after, send } = await resumeCard('The controller is still answering.');
    expect(send).toHaveBeenCalledTimes(1);
    expect(text(one(after, byAttr('data-job', 'message')))).toContain('The controller is still answering.');
  });

  // The owner does not want a "?" alone on its own line (walkthrough of PR 223, picture 20).
  it('puts the Pause and Resume help on the Resume row, never on a line of its own', async () => {
    const { before: tree } = await resumeCard(null, snap({ base: 'HELD', identity: { fb: 450.04 }, live: { ...HELD, spe: 1 }, job: job({ phase: 'paused', message: STOP_TEXT.pausedSpindleOn, startedAt: 0, sent: 1, acked: 1, executing: { n: 1, line: 1 } }) }));
    const grid = one(tree, (e) => e.props['class'] === 'job-status-grid');
    const holders = grid.children.filter((c): c is El => typeof c !== 'string' && text(c).includes('spindle spin-up'));
    expect(holders.map((c) => c.props['data-job'])).toEqual(['resume-row']);
  });

  // Review RA-S1: the help's copy must not sit inside the live region, or opening it could be read out as news.
  it('keeps the Resume row live region to its words, without the help or the button', async () => {
    const { before: tree } = await resumeCard(null, snap({ base: 'HELD', identity: { fb: 450.04 }, live: { ...HELD, spe: 1 }, job: job({ phase: 'paused', message: STOP_TEXT.pausedSpindleOn, startedAt: 0, sent: 1, acked: 1, executing: { n: 1, line: 1 } }) }));
    const row = one(tree, byAttr('data-job', 'resume-row'));
    expect(row.props['role']).toBeUndefined();
    const live = all(row, byAttr('role', 'status'));
    expect(live).toHaveLength(1);
    expect(text(live[0] as El)).toBe(STOP_TEXT.pausedSpindleOn);
  });

  it('puts the help beside the phase while a running job is held, never on a line of its own', () => {
    const { model } = liveModel(snap({ identity: { fb: 450.04 }, live: { hold: 4 }, job: job({ phase: 'running', startedAt: 0, sent: 1, acked: 1, executing: { n: 1, line: 1 } }) }));
    const grid = one(root(h(JobStatus, { model })), (e) => e.props['class'] === 'job-status-grid');
    const holders = grid.children.filter((c): c is El => typeof c !== 'string' && text(c).includes('spindle spin-up'));
    expect(holders.map((c) => c.props['class'])).toEqual(['job-status-head']);
  });

  it('has no Resume row while the job runs', () => {
    const { model } = liveModel(snap({ base: 'RUNNING', job: job({ phase: 'running', startedAt: 0, sent: 1, acked: 1, executing: { n: 1, line: 1 } }) }));
    const tree = root(h(JobStatus, { model }));
    expect(all(tree, byAttr('data-job', 'resume-row'))).toHaveLength(0);
    expect(all(tree, byAttr('data-machine-control', 'resume'))).toHaveLength(0);
  });
});

describe('a stopped job holds where it stopped (S7)', () => {
  it('shows the stop line and its progress, not the board’s later line, and marks the bar Stopped', () => {
    const stopped = snap({
      base: 'IDLE_HOMED',
      job: job({ phase: 'stopped', total: 34, startedAt: 0, endedAt: 1, acked: 29, executing: { n: 29, line: 23 }, stoppedAt: { n: 12, line: 10 }, message: 'Stopped at line 10: queue cleared, spindle and coolant off' }),
    });
    const { model } = liveModel(stopped);
    const tree = root(h(JobStatus, { model }));
    expect(text(one(tree, byAttr('data-job', 'line')))).toBe('Stopped at file line 10');
    expect(text(one(tree, byAttr('data-job', 'pct')))).toBe('stopped at 35%');
    const bar = one(tree, byAttr('role', 'progressbar'));
    expect(bar.props['aria-valuenow']).toBe(35);
    expect(bar.props['aria-valuetext']).toBe('Stopped at 35%');
    expect(String(bar.props['class'])).toContain('stopped');
  });
  it('a job that finished is not marked stopped', () => {
    const { model } = liveModel(snap({ job: job({ phase: 'done', total: 2, startedAt: 0, endedAt: 1, acked: 2, executing: { n: 2, line: 2 } }) }));
    const tree = root(h(JobStatus, { model }));
    expect(text(one(tree, byAttr('data-job', 'pct')))).toBe('100%');
    expect(String(one(tree, byAttr('role', 'progressbar')).props['class'])).not.toContain('stopped');
  });
});

it('450.04 adds spin-up help; older builds keep their card', () => {
  for (const fb of [450.02, 450.04]) {
    const { model } = liveModel(snap({ identity: { fb }, job: job({ phase: 'paused', startedAt: 0 }), live: { ...HELD, spe: 0 } }));
    expect(renderToString(h(JobStatus, { model })).includes('spindle spin-up')).toBe(fb >= 450.04);
  }
});
