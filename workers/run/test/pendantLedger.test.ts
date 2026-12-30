import { expect, it } from 'vitest';
import { accountDecision, type Ledger } from '../src/pendantLedger.ts';

it('admits eight rooms, replaces the same room, ignores a late release and expires stale leases', () => {
  const ledger: Ledger = { pc: [], phone: [], rooms: [] };
  const open = (id: number, lease: string, now = 0) =>
    accountDecision(ledger, { op: 'pc', room: String(id), lease }, now);
  for (let i = 0; i < 8; i++) expect(open(i, 'a')).toBe(204);
  expect(open(8, 'a')).toBe(429);
  expect(open(0, 'b')).toBe(204);
  accountDecision(ledger, { op: 'release', room: '0', lease: 'a' }, 1);
  expect(open(8, 'a', 1)).toBe(429);
  accountDecision(ledger, { op: 'release', room: '0', lease: 'b' }, 1);
  expect(open(8, 'a', 1)).toBe(204);
  expect(open(9, 'a', 12 * 3600000)).toBe(204);
});

it('keeps a rolling 160 per side, independent of other accounts', () => {
  const ledger: Ledger = { pc: [], phone: [], rooms: [] };
  for (const op of ['pc', 'phone'] as const) {
    const call = { op, room: 'one', lease: 'a' };
    for (let i = 0; i < 160; i++) expect(accountDecision(ledger, call, i)).toBe(204);
    expect(accountDecision(ledger, call, 599999)).toBe(429);
    const other: Ledger = { pc: [], phone: [], rooms: [] };
    expect(accountDecision(other, { ...call, op: 'pc' }, 599999)).toBe(204);
    expect(accountDecision(other, call, 599999)).toBe(204);
    expect(accountDecision(ledger, call, 600000)).toBe(204);
    expect(accountDecision(ledger, call, 600000)).toBe(429);
  }
});
