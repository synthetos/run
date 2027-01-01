/** A job at a breakpoint (H75): the title, the spindle tile and the button say what is true now. */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resumeAction } from '../src/workspace/resumeAction.ts';
import { stripStatus } from '../src/workspace/status.ts';
import { JobStatus, JobStopCard } from '../src/workspace/views/JobViews.ts';
import { BreakpointResume, breakpointNote } from '../src/workspace/views/run/breakpointStop.tsx';
import { newToolStop } from '../src/workspace/views/run/toolResume.ts';
import { job, liveModel, snap, view } from './jobFixtures.ts';
import { root, text } from './tree.ts';

const W43 = 'Stopped at breakpoint · before line 9';
const SWITCHED_OFF = { spindle: 'cw' as const, speed: 16000, restartsSpindle: false };
const at = (spindleOff?: object, extra: object = {}) => job({
  phase: 'breakpoint', startedAt: 1, message: W43, executing: { n: 1, line: 8 }, remainingSeconds: 82,
  stop: { kind: 'breakpoint', line: 9, ...(spindleOff === undefined ? {} : { spindleOff: { ...SWITCHED_OFF, ...spindleOff } }) }, ...extra,
});
const AT_REST = { stat: 3, hold: 0, vel: 0, pos: {}, mpo: {}, machineClass: 'programStop' };
const shown = (live: object, j = at()) => snap({ base: 'PROGRAM_PAUSED', live: { ...AT_REST, ...live }, job: j });
const plain = (html: string) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|').replace(/[   ]/g, ' ');

afterEach(newToolStop);

describe('what the card and the strip say', () => {
  it.each([
    ['on', { spe: 1, sps: 16000 }, undefined, 'Paused · spindle still on', '|Spindle on|16 000 |rpm|'],
    ['on, the speed not reported', { spe: 1 }, undefined, 'Paused · spindle still on', '|Spindle|On|'],
    ['switched off', { spe: 0, sps: 0 }, {}, 'Paused', '|Off · starts at|16 000 |rpm|'],
    ['switched off, the report still to come', { spe: 1, sps: 16000 }, {}, 'Paused · spindle still on', '|Spindle on|16 000 |rpm|'],
    ['switched off, and the file starts it', { spe: 0 }, { restartsSpindle: true }, 'Paused', '|Spindle|Off|'],
    ['switched off, the speed not known', { spe: 0 }, { speed: null }, 'Paused', '|Spindle|Off|'],
    ['off in the file', { spe: 0 }, undefined, 'Paused', '|Spindle|Off|'],
  ] as const)('%s', (...[, live, off, title, tile]) => {
    const s = shown(live, at(off));
    expect(stripStatus(view(s), null)).toMatchObject({ title, tone: 'hold', text: null });
    const { model } = liveModel(s);
    const card = plain(renderToString(h(JobStatus, { model, footer: true })));
    expect(card).toContain(tile);
    expect(card).toContain('|Stopped at breakpoint| · |before line 9|');
    expect(card).toContain('|Remaining|');
    expect(card).not.toContain('Elapsed');
    expect(card).not.toContain('still on');
  });
});

describe('the button', () => {
  const press = async (off: object | undefined) => {
    const send = vi.fn(async () => null);
    const button = root(h(BreakpointResume, { job: at(off), send }));
    (button.props['onClick'] as () => void)();
    await Promise.resolve();
    return { label: text(button), sent: send.mock.calls.map(([c]: unknown[]) => c) };
  };

  it.each([
    ['as it is', undefined, 'Resume', false],
    ['Run starts the spindle', {}, 'Resume, spindle on', true],
    ['the file starts the spindle', { restartsSpindle: true }, 'Resume, spindle on', false],
  ] as const)('%s', async (_, off, label, spindleRestart) => {
    expect(await press(off)).toEqual({ label, sent: [{ op: 'resume', skip: false, spindleRestart }] });
  });

  it('the file moves first and starts the spindle then: the button says so, and Run starts nothing', async () => {
    const send = vi.fn(async () => null);
    const button = root(h(BreakpointResume, { job: at(undefined, { stop: { kind: 'breakpoint', line: 9, spindleFollows: true } }), send }));
    expect(text(button)).toBe('Resume, spindle on');
    (button.props['onClick'] as () => void)();
    await Promise.resolve();
    expect(send.mock.calls).toEqual([[{ op: 'resume', skip: false, spindleRestart: false }]]);
  });

  it('the speed is not known: nothing is sent, and both cards say why', async () => {
    expect(await press({ speed: null })).toEqual({ label: 'Resume', sent: [] });
    expect(breakpointNote(at({ speed: null }))).toBe('The spindle was on, but its speed is not known.');
    const { model } = liveModel(shown({ spe: 0 }, at({ speed: null })));
    expect(renderToString(h(JobStopCard, { model, compact: true }))).toContain('its speed is not known');
  });

  it('why the last one came to nothing stands beside it, W43 does not stand there twice', () => {
    expect(breakpointNote(at({}))).toBeNull();
    expect(breakpointNote(at({}, { message: 'The controller refused M3 S16000 (status 99).' }))).toBe('The controller refused M3 S16000 (status 99).');
  });

  it('the strip and a typed ~ offer no Resume at a breakpoint: they cannot say that the spindle starts', () => {
    expect(resumeAction(liveModel(shown({ spe: 0 }, at({}))).model)).toBeNull();
  });
});
