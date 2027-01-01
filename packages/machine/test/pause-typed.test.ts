/** A Pause at rest while a typed line is out: the line may have moved the machine, so "nothing changed" is not said (TW-5). */
import { PAUSED_AT_REST, STOP_TEXT } from '@synthetos/safety';
import { expect, it } from 'vitest';
import { boardIn } from './droppedPressHarness.ts';

it('a typed move that is over before the Pause takes hold: only that the machine was idle', async () => {
  const said = new Set<string | undefined>();
  for (const wait of [0, 20, 40, 60, 80, 100, 130, 160, 200, 250]) {
    const h = await boardIn('');
    expect(h.session.request({ intent: 'typedMove', line: 'G1 X0.01 F600', travel: null, lowZ: null })).toEqual({ allowed: true });
    await h.run(wait);
    const out = h.session.state.motion?.op === 'typed';
    expect(h.session.request({ intent: 'feedhold' })).toEqual({ allowed: true });
    await h.run(5000);
    if (out) said.add(h.session.state.notices.motion?.text);
  }
  expect(said).toContain(PAUSED_AT_REST);
  expect(said).not.toContain(STOP_TEXT.pausedIdle);
});
