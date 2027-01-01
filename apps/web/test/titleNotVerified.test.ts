/**
 * The position question when no answer trusts the position (WK-10): it asks nothing that only a missing button could
 * answer. Its title says what stands, Later closes it, and no sentence names a button that is not there.
 */
import { RESET_AND_RECONNECT, w6CutJobBody, w6CutJobQuestion, w6LostBody, w6NotVerified, w6Question, w6QuestionBody, w6ReloadBody, w6ReloadQuestion } from '@synthetos/safety';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { describe, expect, it } from 'vitest';
import { UnknownModal, askUnknownAgain } from '../src/workspace/unknownModal.ts';
import { positionQuestion } from '../src/workspace/unknownQuestion.ts';
import { liveModel, snap, view } from './jobFixtures.ts';

const count = (trusted: boolean) => ({ positionCount: { trusted, zeros: {}, start: null } });
const notices = (extra: object = {}) => ({ notices: { adviseEstop: false, ...extra } });
const live = (extra: object) => ({ live: { ...snap().live, ...extra } });
const reload = (reloadBoard?: 'same' | 'different') => notices({ previousLiveSession: true, ...(reloadBoard ? { reloadBoard } : {}) });
const NOT_HOMED = 'The machine is not homed: home again before relying on positions.';
const HOMING = live({ interruptedHome: ['x'] });
const TITLE = 'Position not verified';

it.each([
  { label: 'a restart, or one that cannot be ruled out', s: { ...notices(), ...count(false) }, body: NOT_HOMED, setPosition: true },
  { label: 'a fault acknowledged, with the limit that was hit', s: { ...notices({ limitHit: 'X max limit hit (input 2).' }), ...count(false) }, body: 'X max limit hit (input 2).', setPosition: true },
  { label: 'a homing cut off', s: { ...notices(), ...HOMING }, body: NOT_HOMED, setPosition: true },
  { label: 'a homing cut off after a reload', s: { ...reload('same'), ...HOMING }, body: w6QuestionBody(), setPosition: true },
  { label: 'a homing cut off on another board', s: { ...reload('different'), ...HOMING }, body: null, setPosition: true },
  { label: 'an alarm in doubt', s: { ...notices(), ...count(false), ...live({ machineClass: 'alarm' }) }, body: RESET_AND_RECONNECT, setPosition: false },
  { label: 'a reload, this board', s: { ...reload('same'), ...count(false) }, body: w6QuestionBody(), setPosition: false },
  { label: 'a reload, board not known', s: { ...reload(), ...count(false) }, body: w6QuestionBody(), setPosition: false },
  { label: 'a reload, another board', s: { ...reload('different'), ...count(false) }, body: null, setPosition: false },
])('$label', ({ s, body, setPosition }) => {
  expect(positionQuestion(snap(s), {})).toEqual({ title: TITLE, body, verify: null, later: 'Later', setPosition });
  expect(w6NotVerified()).toBe(TITLE);
});

it('a link this page lost keeps its sentence', () => {
  expect(positionQuestion(snap({ ...reload(), ...count(false) }), { lostHere: true })).toMatchObject({ title: TITLE, body: w6LostBody(), verify: null, later: 'Later' });
});

const STOPPED = { machineClass: 'alarm' };
it.each([
  { label: 'a limit that was hit', s: { ...notices({ previousLiveSession: true, reloadBoard: 'different', limitHit: 'X max limit hit (input 2).' }), ...count(false) }, here: {}, body: 'X max limit hit (input 2).' },
  { label: 'an alarm', s: { ...reload('different'), ...count(false), ...live(STOPPED) }, here: {}, body: RESET_AND_RECONNECT },
  { label: 'a job that was cut off', s: { ...reload('different'), ...count(false), ...live({ interruptedJob: true }) }, here: {}, body: w6CutJobBody() },
  { label: 'a link this page lost', s: { ...reload('different'), ...count(false) }, here: { lostHere: true }, body: w6LostBody() },
])('a different board keeps the sentence of $label (TN-1)', ({ s, here, body }) => {
  expect(positionQuestion(snap(s), here).body).toBe(body);
});

it.each([true, false])('a job that was cut off keeps its own title (position count trusted: %s)', (trusted) => {
  expect(positionQuestion(snap({ ...notices(), ...count(trusted), ...live({ interruptedJob: true }) }), {})).toMatchObject({ title: w6CutJobQuestion(), body: w6CutJobBody(), verify: null, later: 'Later' });
});

it('with an answer that trusts the position both questions are as before', () => {
  expect(positionQuestion(snap({ ...notices(), ...count(true) }), {})).toMatchObject({ title: w6Question(), verify: "It hasn't moved", later: 'Later' });
  expect(positionQuestion(snap({ ...reload('same'), ...count(true) }), {})).toMatchObject({ title: w6ReloadQuestion(), body: w6ReloadBody(), verify: 'Position is right', later: 'Not sure' });
  expect(positionQuestion(snap({ ...reload('different'), ...count(true) }), {})).toMatchObject({ title: w6ReloadQuestion(), body: 'Position not verified.', later: 'Not sure' });
});

/** The question as it is drawn, asked for from Check…. */
function shown(extra: object): string {
  const { model } = liveModel(snap());
  model.live.value = view(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN', ...extra }));
  askUnknownAgain(model);
  const html = renderToString(h(UnknownModal, { model }));
  askUnknownAgain();
  return html;
}

it('on another board the words stand there once', () => {
  const html = shown({ ...reload('different'), ...count(false) });
  expect(html.match(/Position not verified/g)).toHaveLength(1);
  expect(html).not.toContain('<p></p>');
});

describe('after a Set position that was not verified (TN-2)', () => {
  const failed = (notice: object, text = 'Position not verified.') => ({ notices: { ...(notice as { notices: object }).notices, change: { kind: 'failed', unverified: true, text, at: 1 } } });

  it.each([
    { label: 'under the title', s: { ...failed(notices()), ...count(false) } },
    { label: 'on another board, under the title', s: { ...failed(reload('different')), ...count(false) } },
    { label: 'on another board, under the sentence', s: { ...failed(reload('different')), ...count(true) } },
  ])('the words stand there once: $label', ({ s }) => {
    const html = shown(s);
    expect(html.match(/Position not verified/g)).toHaveLength(1);
    expect(html).not.toContain('role="status"');
  });

  it('they are said where nothing else says them', () => {
    expect(shown({ ...failed(notices()), ...count(true) })).toContain('<p role="status">Position not verified.</p>');
  });

  it('any other answer is said under that title', () => {
    expect(shown({ ...failed(notices(), 'G55 was not selected. Press again.'), ...count(false) })).toContain('<p role="status">G55 was not selected. Press again.</p>');
  });
});
