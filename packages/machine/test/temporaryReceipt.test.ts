import { expect, it } from 'vitest';
import { acceptReadback, beginReceipt } from '../src/session/changeReceipt.ts';
import { ready, tx, value } from './jobLayerHarness.ts';

const xyz = { x: 0, y: 0, z: 0 };

it('does not claim no shift without a matching, successful earlier G92 read', async () => {
  const s = await ready();
  for (const prior of [{}, { g92: value(xyz, 1) }, { g92: value({ ...xyz, b: 4 }) }]) {
    const { t } = tx({ ...s, values: prior });
    const receipt = { ...beginReceipt(t, ['g92'], 'Set', 1), settingTemporary: true };
    acceptReadback(t, { receipt, purpose: 'request', token: 'g92' }, value(xyz));
    expect(t.s.notices.change?.text).toBe('G92 was sent. Its value is 0.');
  }
});

it('counts an offset on a reported rotary axis even when XYZ are zero', async () => {
  const { t } = tx(await ready());
  const receipt = { ...beginReceipt(t, ['g92'], 'Set', 1), settingTemporary: true };
  acceptReadback(t, { receipt, purpose: 'request', token: 'g92' }, value({ ...xyz, c: 4 }));
  expect(t.s.notices.change?.text).toBe('Set');
});
