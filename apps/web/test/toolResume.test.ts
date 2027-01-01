/** Resume at a tool change: one press, on a button that says when the spindle turns on (C35), and the way back on the tool's name. */
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { renderToString } from 'preact-render-to-string';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JobStopCard } from '../src/workspace/views/JobViews.ts';
import { TOOL_RESUME_GUARD_MS, ToolResumeButton, dropToolRefusal, newToolStop, toolResumeAnswer } from '../src/workspace/views/run/toolResume.ts';
import { resumeFace, resumeWay } from '../src/workspace/views/run/toolResumeFace.ts';
import { job, liveModel, snap } from './jobFixtures.ts';
import { miniHost } from './miniDom.ts';
import { root, text } from './tree.ts';

const change = (extra: object = {}) => ({ line: 10, tool: 7, spindle: 'off' as const, speed: null, mist: false, flood: false, restartsSpindle: false, moved: false, zero: null, zeroed: false, ...extra }) as unknown as Parameters<typeof resumeFace>[0];
const RUN_STARTS = { spindle: 'cw', speed: 16000 };
const SPEED_UNKNOWN = 'The spindle was on, but its speed is not known.';

/** The session answers when the test says so. */
function later() {
  let settle!: (note: string | null) => void;
  const send = vi.fn(() => new Promise<string | null>((r) => { settle = r; }));
  return { send, answer: (note: string) => settle(note) };
}

afterEach(() => { newToolStop(); vi.unstubAllGlobals(); });

describe('the button says what one press does', () => {
  it.each([
    ['the spindle stays off', {}, 'Resume', false, null],
    ['Run turns it on', RUN_STARTS, 'Resume, spindle on', true, null],
    ['Run turns it on the other way', { ...RUN_STARTS, spindle: 'ccw' }, 'Resume, spindle on', true, null],
    ['the file turns it on', { restartsSpindle: true }, 'Resume, spindle on', false, null],
    ['the file turns it on again', { ...RUN_STARTS, restartsSpindle: true }, 'Resume, spindle on', false, null],
    ['the file turns it on, and the speed before is not known', { spindle: 'cw', restartsSpindle: true }, 'Resume, spindle on', false, null],
    ['the file turns it on after a move', { spindleFollows: true }, 'Resume, spindle on', false, null],
    ['Run turns it on, and the file again after a move', { ...RUN_STARTS, spindleFollows: true }, 'Resume, spindle on', true, null],
    ['the speed is not known', { spindle: 'cw' }, 'Resume', false, SPEED_UNKNOWN],
    ['the speed is not known, and the file gives one after a move', { spindle: 'cw', spindleFollows: true }, 'Resume', false, SPEED_UNKNOWN],
  ] as const)('%s', async (...[, extra, label, spindleRestart, off]) => {
    const tc = change(extra);
    expect(resumeFace(tc)).toEqual({ label, spindleRestart, off });
    const send = vi.fn(async () => null);
    const button = root(h(ToolResumeButton, { tc, send }));
    expect(text(button)).toBe(label);
    expect(button.props).toMatchObject({ 'aria-disabled': off === null ? undefined : 'true', title: off ?? undefined });
    expect(button.props['disabled']).toBeUndefined();
    (button.props['onClick'] as () => void)();
    await Promise.resolve();
    expect(send.mock.calls).toEqual(off === null ? [[{ op: 'resume', skip: false, spindleRestart }]] : []);
    const { model } = liveModel(snap({ job: job({ phase: 'toolChange', startedAt: 1, toolChange: tc }) }));
    expect(renderToString(h(JobStopCard, { model })).includes(SPEED_UNKNOWN)).toBe(off !== null);
  });
});

it('the tool\'s name says the way back, only what is true now', () => {
  const line = 'Tool change at line 10.';
  const back = 'Resume goes back to where the job stopped, at a safe height.';
  const spindle = 'Then Run starts the spindle at 16 000 rpm.';
  const way = (extra: object) => resumeWay(change(extra)).replace(/[   ]/g, ' ');
  expect(way({ ...RUN_STARTS, moved: true })).toBe(`${line} ${back} ${spindle}`);
  expect(way({ moved: true })).toBe(`${line} ${back}`);
  expect(way(RUN_STARTS)).toBe(`${line} ${spindle}`);
  for (const extra of [{}, { moved: null }, { ...RUN_STARTS, restartsSpindle: true }, { spindle: 'cw' }]) expect(way(extra)).toBe(line);
  const { model } = liveModel(snap({ job: job({ phase: 'toolChange', startedAt: 1, toolChange: change({ moved: true }) }) }));
  for (const compact of [false, true]) {
    const card = renderToString(h(JobStopCard, { model, compact }));
    expect(card).toContain('aria-describedby="tool-way-help"');
    expect(card).toContain(back);
    expect(card).not.toMatch(/C34|confirm-restart|Hands clear/);
  }
});

describe('one press sends one Resume', () => {
  const button = (send: () => Promise<string | null>) => root(h(ToolResumeButton, { tc: change(RUN_STARTS), send })).props as { onClick: () => void; 'aria-disabled'?: string };
  const settle = async () => { for (let i = 0; i < 4; i += 1) await Promise.resolve(); };

  it('it is off until the session answered, and the card says why it was refused', async () => {
    const { send, answer } = later();
    button(send).onClick();
    expect(button(send)['aria-disabled']).toBe('true');
    button(send).onClick();
    // A zero read back meanwhile does not free it.
    dropToolRefusal();
    button(send).onClick();
    expect(send).toHaveBeenCalledOnce();
    answer('The machine position is not known.');
    await settle();
    expect(button(send)['aria-disabled']).toBeUndefined();
    const { model } = liveModel(snap({ job: job({ phase: 'toolChange', startedAt: 1, toolChange: change() }) }));
    expect(renderToString(h(JobStopCard, { model }))).toContain('The machine position is not known.');
    dropToolRefusal();
    expect(renderToString(h(JobStopCard, { model }))).not.toContain('The machine position is not known.');
  });

  it('a second press before the page is drawn again sends nothing', () => {
    const { send } = later();
    const drawn = button(send);
    drawn.onClick();
    drawn.onClick();
    expect(send).toHaveBeenCalledOnce();
  });

  it('an answer for an earlier stop says nothing about this one', async () => {
    const { send, answer } = later();
    button(send).onClick();
    newToolStop();
    answer('late');
    await settle();
    expect(toolResumeAnswer.value).toEqual({ sending: false, note: null });
  });

  it('a request that fails is said, and the button comes back', async () => {
    button(() => Promise.reject(new Error('gone'))).onClick();
    await settle();
    expect(toolResumeAnswer.value).toEqual({ sending: false, note: 'The worker could not complete the request.' });
  });
});

it('takes no press in its first second, and again not in the second after a refusal', async () => {
  let now = 0;
  vi.stubGlobal('performance', { now: () => now });
  const { send, answer } = later();
  const host = miniHost();
  const draw = () => act(() => { render(h(ToolResumeButton, { tc: change(), send }), host as unknown as Element); });
  const press = (at: number) => act(async () => {
    now = at;
    const el = host.find('data-action', 'tool-resume')!;
    for (const type of ['pointerdown', 'click']) el.dispatchEvent(Object.defineProperties(new Event(type), { timeStamp: { value: at }, detail: { value: 1 } }));
    await Promise.resolve();
  });
  await draw();
  await press(TOOL_RESUME_GUARD_MS - 1);
  expect(send).not.toHaveBeenCalled();
  await press(TOOL_RESUME_GUARD_MS);
  expect(send).toHaveBeenCalledOnce();
  await draw();
  await act(async () => { answer('No.'); await Promise.resolve(); });
  await draw();
  await press(2 * TOOL_RESUME_GUARD_MS - 1);
  expect(send).toHaveBeenCalledOnce();
  await press(2 * TOOL_RESUME_GUARD_MS);
  expect(send).toHaveBeenCalledTimes(2);
});
