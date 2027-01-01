import { stripStatus } from '../src/workspace/status.ts';
import { view } from './jobFixtures.ts';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { describe, expect, it } from 'vitest';
import { JobStatus } from '../src/workspace/views/JobStatusCard.ts';
import { job, liveModel, snap } from './jobFixtures.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { readouts } from '../src/workspace/spindleReadout.ts';

describe('JobStatus progress and board reports', () => {
  it('omits the line after Start is refused before sending anything', () => {
    const { model } = liveModel(snap({ job: job({ phase: 'failed', startedAt: 0, endedAt: 2,
      message: 'The job did not start: the controller refused G90 (status 30).' }) }));
    const html = renderToString(h(JobStatus, { model }));
    expect(html).toContain('controller refused G90');
    expect(html).not.toContain('data-job="line"');
    expect(html).not.toContain('Starting');
  });
  it('never substitutes the last answer or a late report for an unknown stop', () => {
    const { model } = liveModel(snap({ job: job({ phase: 'stopped', startedAt: 0, endedAt: 2, total: 115,
      stoppedAt: null, executing: { n: 27, line: 32 }, acked: 27 }) }));
    const html = renderToString(h(JobStatus, { model }));
    expect(html).toContain('No line reported');
    expect(html).not.toContain('aria-valuenow');
  });
  it.each([['in', 'in/min'], ['mm', 'mm/min'], [null, 'units/min']] as const)('uses the strip unit for %s', (units, label) => {
    const { model } = liveModel(snap({ job: job({ phase: 'running', startedAt: 0 }), live: { vel: 10, feed: 10 } }));
    const view = model.live.value;
    const message = view.message!;
    model.live.value = { ...view, message: { ...message, dro: { ...message.dro, units } } };
    expect(renderToString(h(JobStatus, { model }))).toContain(`10 / 10 ${label}`);
  });

  it.each([
    { total: 0, acked: 0, label: 'Starting' },
    { total: 3, acked: 2, label: 'Waiting for the board’s report' },
    { total: 3, acked: 4, label: 'Waiting for the board’s report' },
  ])('without a reported line, ignores $acked acknowledgements out of $total', ({ total, acked, label }) => {
    const { model } = liveModel(snap({ job: job({ phase: 'running', startedAt: 0, total, acked }) }));
    const html = renderToString(h(JobStatus, { model }));
    expect(html).not.toContain('aria-valuenow');
    expect(html).not.toContain('(estimate)');
    expect(html).toContain(`data-job="line">${label}</dd>`);
    expect(html).not.toContain('aria-valuetext');
  });

  it('holds the failed line and shows the failure as an alert with rounded feed readings', () => {
    const { model } = liveModel(snap({
      job: job({ phase: 'failed', startedAt: 0, endedAt: 1, total: 3, acked: 3,
        stoppedAt: { n: 1, line: 5 }, executing: { n: 3, line: 10 }, message: 'Job failed' }),
      live: { vel: 12.6, feed: 37.3 },
    }));
    expect(renderToString(h(JobStatus, { model }))).toMatchInlineSnapshot(`"<section class="job-status phase-failed" data-job="status" data-phase="failed" aria-label="Job"><div class="job-status-grid"><div class="job-status-head"><strong data-job="phase">Ended</strong><span class="job-pct" data-job="pct">stopped at 33%</span></div><div class="job-progress stopped" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="33" aria-valuetext="Stopped at 33%" data-stopped="true"><i style="width:33%;"></i></div><div class="run-data"><dl class="run-wells"><div><dt>Took</dt><dd data-job="elapsed">4 s</dd></div><div><dt>Lines</dt><dd data-job="lines">1 of 3</dd></div></dl><dl class="job-facts"><div><dt>Line</dt><dd data-job="line">Stopped at file line 5</dd></div><div><dt>Feed, actual / programmed</dt><dd data-job="feed">13 / 37 units/min</dd></div><div><dt>Spindle</dt><dd>Unknown</dd></div></dl></div><p class="job-message danger" data-job="message" role="alert">Job failed</p></div></section>"`);
  });

  it.each([0, 4])('shows output help during a running job only in hold (hold %i)', (hold) => {
    const { model } = liveModel(snap({
      job: job({ phase: 'running', startedAt: 0 }), identity: { fb: 450.04 }, live: { hold },
    }));
    const html = renderToString(h(JobStatus, { model }));
    expect(html.includes('spindle spin-up')).toBe(hold !== 0);
    expect(html).toContain('data-job="feed">unknown<');
    expect(html).not.toContain('data-machine-control="resume"');
  });

  it.each([null, { n: 2, line: 7 }])('on loss distinguishes the last report %o from queued lines', stoppedAt => {
    const { model } = liveModel(snap({
      base: 'RUNNING', overlays: ['LOST'], live: { feed: 800, vel: 800, line: 8, machineClass: 'running' },
      job: job({ phase: 'failed', startedAt: 0, endedAt: 1, stoppedAt, acked: 8, executing: { n: 8, line: 23 },
        message: 'The connection was lost. The machine may keep running what it had queued.' }),
    }));
    const html = renderToString(h(JobStatus, { model }));
    expect(html).toContain('Connection lost');
    expect(html).toContain(stoppedAt ? 'Last reported file line 7' : 'No line reported');
    expect(html).not.toMatch(/stopped at|Not running|line 23|800|progressbar/i);
  });

  it('does not show stale feed or a running line in the disconnected strip', () => {
    const { model } = liveModel(snap({ overlays: ['LOST'], live: { feed: 800, vel: 800, line: 2, machineClass: 'running' } }));
    const view = model.live.value;
    const message = view.message!;
    const items = readouts({ ...view, message: { ...message, dro: { ...message.dro, units: 'mm' } } }, null);
    expect(items.find(item => item.label === 'Feed')?.value).toBe('Unknown');
    expect(items.find(item => item.label === 'Job')?.value).toBe('Connection lost');
  });
});

it('does not present the last feed as current when a stopped job loses its link', () => {
  const { model } = liveModel(snap({ job: job({ phase: 'stopped', startedAt: 1, endedAt: 2 }),
    overlays: ['LOST'], live: { vel: 0, feed: 800 } }));
  expect(renderToString(h(JobStatus, { model }))).toContain('unknown / unknown');
});

it('shows only the actual speed until the board reports a programmed feed', () => {
  const shown = (live: Record<string, number>) => {
    const { model } = liveModel(snap({ job: job({ phase: 'running', startedAt: 1 }), live }));
    const html = renderToString(h(JobStatus, { model }));
    return [readouts(model.live.value, null)[0]?.value, /<dt>(Feed[^<]*)<\/dt><dd data-job="feed">([^<]*)</.exec(html)?.slice(1)];
  };
  expect(shown({ vel: 0 })).toEqual(['0', ['Feed, actual', '0 units/min']]);
  expect(shown({ vel: 0, feed: 900 })).toEqual(['0 / 900', ['Feed, actual / programmed', '0 / 900 units/min']]);
});

it('a finished job counts the file’s own lines; without its file open, the commands sent', () => {
  const lines = (phase: 'done' | 'stopped') => {
    const { model } = liveModel(snap({ job: job({ phase, startedAt: 1, endedAt: 9, total: 42, sent: 21, hash: 'h' }) }));
    return /data-job="lines">([^<]*)</.exec(renderToString(h(JobStatus, { model })))?.[1];
  };
  const before = currentFile.peek();
  const open = (hash: string) => { currentFile.value = { name: 'part.nc', bytes: new Uint8Array(1), preview: { hash, fileLines: 28 } } as never; };
  try {
    open('h');
    expect(lines('done')).toBe('28 of 28');
    expect(lines('stopped')).toBe('21 of 42 commands sent');
    open('another');
    expect(lines('done')).toBe('42 of 42 commands sent');
  } finally { currentFile.value = before; }
});

it('retires Resumed after the job ends while keeping the last reported file line', () => {
  const s = snap({ job: job({ phase: 'done', startedAt: 10, endedAt: 30 }), notices: { adviseEstop: false, motion: { kind: 'resumed', text: 'Resumed', at: 20 } } });
  expect(stripStatus(view(s), null).text).toBeNull();
});

it('shows Resumed only while the hold is let go, never at the next tool change or at rest (bench 201, P1-4)', () => {
  const notices = { adviseEstop: false, motion: { kind: 'resumed', text: 'Resumed', at: 20 } };
  const text = (extra: Record<string, unknown>) => stripStatus(view(snap({ notices, ...extra })), null).text;
  expect(text({ job: job({ phase: 'toolChange', startedAt: 10 }) })).toBeNull();
  expect(text({ job: job({ phase: 'done', startedAt: 10, endedAt: 15 }) })).toBeNull();
  expect(text({ live: { machineClass: 'held', vel: 0 }, job: job({ phase: 'programStop', startedAt: 10 }) })).toBeNull();
  expect(text({ live: { machineClass: 'held', vel: 0 }, job: job({ phase: 'running', startedAt: 10 }) })).toBe('Resumed');
});

it.each([null, { n: 2, line: 3 }])('shows the tool-change source line independently of the previous executing report %j', executing => {
  const toolChange = { line: 5, tool: 2, spindle: 'off' as const, speed: null, mist: false, flood: false, restartsSpindle: false, moved: false };
  const { model } = liveModel(snap({ job: job({ phase: 'toolChange', startedAt: 0, toolChange, executing, acked: 4, total: 10 }) }));
  const html = renderToString(h(JobStatus, { model }));
  expect(html).toContain('data-job="line">Tool change at line 5</dd>');
  if (!executing) expect(html).not.toContain('aria-valuenow');
});

it('pairs the elapsed and remaining wells and reports only completed lines on finish', () => {
  const { model } = liveModel(snap({ job: job({ phase: 'running', startedAt: 0, total: 31, acked: 31, executing: { n: 8, line: 10 } }) }));
  const active = renderToString(h(JobStatus, { model }));
  expect(active).toContain('class="run-wells"');
  expect(active).toContain('Remaining, estimate');
  expect(active).not.toContain('31 of 31');
  model.live.value = view(snap({ job: job({ phase: 'done', startedAt: 0, endedAt: 20, total: 31, acked: 31 }) }));
  const finished = renderToString(h(JobStatus, { model }));
  expect(finished).toContain('31 of 31');
  expect(finished).not.toContain('Remaining');
});

describe('Finished is its own moment (owner 2026-12-31)', () => {
  const done = (spindle: string, message: string, coolant: { mist?: boolean; flood?: boolean } = {}) => {
    const endState = { spindle, mist: false, flood: false, ...coolant };
    const { model } = liveModel(snap({ live: { spe: spindle === 'off' ? 0 : 1 }, job: job({ phase: 'done', startedAt: 0, endedAt: 35_000, total: 75, acked: 75,
      executing: { n: 75, line: 75 }, message, report: { endState } as never }) }));
    return renderToString(h(JobStatus, { model }));
  };

  it('shows the mark, the word and the time in the head; Lines and Spindle as facts; no bar, wells or line', () => {
    const html = done('off', 'Job finished: 75 controller lines, spindle and coolant commanded off.');
    expect(html).toMatch(/class="job-status-head"><span class="done-mark" aria-hidden="true">.*<strong data-job="phase">Finished<\/strong><span class="done-took" data-job="elapsed">/);
    expect(html).toMatch(/<dt>Lines<\/dt><dd data-job="lines">75 of 75/);
    expect(html).toContain('<dt>Spindle</dt><dd>Off</dd>');
    expect(html).not.toMatch(/progressbar|run-wells|100%|data-job="line"|Job finished|controller lines/);
  });

  it('keeps the job\'s own sentence when the file leaves an output on', () => {
    const text = 'Job finished: 75 controller lines, spindle ON, coolant off (commanded).';
    expect(done('cw', text)).toContain(text);
    const coolant = 'Job finished: 75 controller lines, spindle off, coolant ON (commanded).';
    for (const left of [{ flood: true }, { mist: true }]) expect(done('off', coolant, left)).toContain(coolant);
  });

  it('a stopped job keeps its card: the bar, the wells and no done mark', () => {
    const { model } = liveModel(snap({ job: job({ phase: 'stopped', startedAt: 0, endedAt: 2, total: 10, stoppedAt: { n: 5, line: 5 } }) }));
    const html = renderToString(h(JobStatus, { model }));
    expect(html).toContain('run-wells');
    expect(html).toContain('progressbar');
    expect(html).not.toContain('done-mark');
  });
});

it('omits the old F word only on a rapid reported for the executing line', () => {
  for (const n of [8, 9]) {
    const move = { k: 2, m: 0, p: null, n };
    const feedLimit = { gaps: null, fi: 1, first: null, prev: null, last: null, move, short: false, unsupported: false };
    const { model } = liveModel(snap({ job: job({ phase: 'running', startedAt: 0, executing: { n: 9, line: 12 }, feedLimit }),
      live: { line: 9, vel: 800, feed: 150 } }));
    const expected = n === 9 ? '800' : '800 / 150';
    expect(readouts(model.live.value, null)[0]?.value).toBe(expected);
    expect(renderToString(h(JobStatus, { model }))).toContain('data-job="feed">' + expected + ' ');
  }
});

it('keeps the stopped receipt while the file is checked again', () => {
  const { model } = liveModel(snap({ job: job({
    phase: 'loading', previousEnd: 'stopped', startedAt: 0, endedAt: 1000,
    stoppedAt: { n: 1, line: 8 }, executing: { n: 2, line: 9 }, total: 4,
  }) }));
  const html = renderToString(h(JobStatus, { model }));
  expect(html).toContain('data-job="phase">Stopped<');
  expect(html).toContain('stopped at 25%');
  expect(html).toContain('Stopped at file line 8');
  expect(model.live.value?.message?.snapshot.job?.phase).toBe('loading');
});
