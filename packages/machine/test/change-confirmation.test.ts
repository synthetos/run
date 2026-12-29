import { expect, it } from 'vitest';
import { answers, connected } from './motionHarness.ts';

const group = '{"r":{"g54":{"x":1,"y":0,"z":0}},"f":[3,0,10]}';
function zero() {
  const d = connected();
  expect(d.intent({ intent: 'setWorkZero', axes: ['z'] }).allowed).toBe(true);
  d.answer(answers(), token => token === 'g54');
  expect(d.writing).toBe('g54');
  return d;
}

it('a G10 acknowledgement cannot verify offsets from a previous read', () => {
  const d = zero();
  expect(d.state.notices.change).toMatchObject({ kind: 'pending', text: '' });
  expect(d.state.values['g54']).toBeUndefined();
  expect(d.state.values['ofs']).toBeUndefined();
  expect(d.state.live.pos.z).toBeUndefined();
  d.answer(answers({ g54: group }), token => token === "pos");
  expect(d.state.notices.change?.kind).toBe('pending');
  d.answer(answers());
  expect(d.state.notices.change?.text).toContain('offsets read back');
});

it('a failed group read prevents the final position reply claiming success', () => {
  const d = zero();
  d.answer(answers({ g54: group, ofs: '{"r":{"ofs":null},"f":[3,100,10]}' }));
  expect(d.state.notices.change?.kind).toBe('failed');
});

it('shows the unverified message only once a read times out', () => {
  const d = zero();
  d.written();
  d.fire('answer');
  expect(d.state.notices.change).toMatchObject({ kind: 'failed', text: 'Position not verified.' });
});
