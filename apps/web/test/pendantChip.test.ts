import { expect, it } from 'vitest';
import { h } from 'preact';
import { PairPopover } from '../src/pendant/PairPopover.tsx';
import { qr } from '../src/qr/matrix.ts';
import { all, root, text } from './tree.ts';

it('renders modules only and preserves a four-module quiet zone', () => {
  const url = 'https://staging.run.synthetos.com/p/#' + 'A'.repeat(43);
  const panel = root(h(PairPopover, {
    state: { phase: 'qr', matrix: qr(url), seconds: 119, refused: false },
    act() {},
  }));
  expect(JSON.stringify(panel)).not.toContain(url.split('#')[1]);
  expect(text(panel)).toContain('Scan to watch');
  expect(text(panel)).toContain('119 s');
  expect(all(panel, el => el.tag === 'svg')[0]?.props.viewBox).toBe('0 0 45 45');
  expect(all(panel, el => el.tag === 'button').map(text)).toEqual(['Cancel']);
});

it('offers only disconnect after pairing and no control even on refusal', () => {
  const panel = root(h(PairPopover, { state: { phase: 'connected', refused: true }, act() {} }));
  expect(text(panel)).toContain('Pendant already paired');
  expect(all(panel, el => el.tag === 'button').map(text)).toEqual(['Disconnect pendant']);
  expect(all(panel, el => el.tag === 'svg')).toHaveLength(0);
});
