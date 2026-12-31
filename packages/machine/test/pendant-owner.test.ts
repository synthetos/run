import { expect, it } from 'vitest';
import { phoneBoard, realtimeNames } from './motionHarness.ts';

const owner = { pendantId: 'phone', n: 1, gesture: 1 };
const page = { owner: 'workspace', holdId: '1' };
const move = { intent: 'jog', axes: { x: 1 }, feed: 432, distanceMm: null } as const;
const renew = { intent: 'jog', renew: true } as const;

it('never starts or extends a pendant hold on an absent, stale or excessive deadline', () => {
  const d = phoneBoard();
  d.intent({ intent: 'feedhold', release: true, owner });
  expect(d.intent({ ...move, owner }).allowed).toBe(false);
  for (const until of [0, 251, NaN]) expect(d.intent({ ...move, owner, until }).allowed).toBe(false);
  expect(d.intent({ ...move, owner, until: 250 }).allowed).toBe(true);
  expect(d.intent({ ...renew, owner, until: 251 }).allowed).toBe(false);
  expect(d.state.motion?.jog?.until).toBe(250);
});

it('matches pairing, session and gesture by value on every extension and scoped release', () => {
  const d = phoneBoard();
  const input = { ...owner };
  expect(d.intent({ ...move, owner: input, until: 250 }).allowed).toBe(true);
  input.n++;
  d.at = 80;
  for (const other of [input, { ...owner, pendantId: 'second' }, { ...owner, gesture: 2 }]) {
    d.intent({ intent: 'feedhold', release: true, owner: other });
    expect(d.intent({ ...renew, owner: other, until: 300 }).allowed).toBe(false);
    expect(d.state.motion?.jog?.renewedAt).toBe(0);
  }
  expect(d.intent({ ...renew, ...page }).allowed).toBe(false);
  expect(d.intent({ ...renew, owner: { ...owner }, until: 300 }).allowed).toBe(true);
  expect(d.state.motion?.jog?.renewedAt).toBe(80);
  d.intent({ intent: 'feedhold', release: true, owner: { ...owner } });
  expect(d.state.motion?.reason).toBe('release');
  expect(d.state.motion?.jogOwner).toEqual(owner);
  expect(d.intent({ ...renew, owner, until: 320 }).allowed).toBe(false);
});

it('a pendant cannot renew or release the page, including an ownerless step', () => {
  const d = phoneBoard();
  d.intent({ ...move, ...page });
  d.intent({ intent: 'feedhold', release: true, owner });
  expect(d.intent({ ...renew, owner, until: 250 }).allowed).toBe(false);
  expect(d.intent({ ...renew, ...page }).allowed).toBe(true);
  const step = phoneBoard();
  step.intent({ ...move, distanceMm: 1 });
  expect(step.state.motion?.jogOwner).toBe('page');
});

for (const stop of [{ intent: 'feedhold' }, { intent: 'feedhold', release: true }, { intent: 'stopJob' }, { intent: 'spindleOffNow' }] as const) {
  it('general stop ends a pendant hold ' + JSON.stringify(stop), () => {
    const d = phoneBoard();
    d.intent({ ...move, owner, until: 250 });
    const mark = d.effects.length;
    d.intent(stop);
    expect(realtimeNames(d, mark)).toEqual(['feedhold']);
    expect(d.state.motion?.jogOwner).toEqual(owner);
    expect(d.state.motion?.phase).toBe('hold');
  });
}
