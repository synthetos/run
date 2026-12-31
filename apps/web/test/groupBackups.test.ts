import { expect, it } from 'vitest';
import { groupBackups } from '../src/firmware/groupBackups.ts';
import type { FirmwareHubView } from '../src/workspace/model.ts';

function copy(n: number, boardId: string | null = 'A', imageKind: 'release' | 'incomplete' | 'custom' = 'release') {
  return { id: String(n), boardId, fb: 450.08, fv: 0.97, takenAt: '2026-12-30T08:0' + n + ':00.000Z',
    imageKind, imageDigest: 'a'.repeat(64), sha256: String(n).repeat(64), size: 123, crc: 14, trigger: 'before-update' } as const;
}

it('keeps the latest of five identical decoded images and all five ids without changing the source', () => {
  const rows = [3, 1, 5, 4, 2].map(n => copy(n));
  const groups = groupBackups(rows);
  expect(groups).toEqual([{ latest: rows[2], ids: ['5', '4', '3', '2', '1'] }]);
  expect(rows.map(r => r.id)).toEqual(['3', '1', '5', '4', '2']);
});

it('separates boards, incomplete evidence and kinds, even with the same bytes', () => {
  const rows = [copy(1), copy(2, 'B'), copy(3, 'A', 'incomplete'), copy(4), copy(5, 'A', 'custom'),
    { ...copy(6), imageDigest: 'b'.repeat(64) }];
  expect(groupBackups(rows).map(g => g.ids)).toEqual([['6'], ['5'], ['4', '1'], ['3'], ['2']]);
});

it('requires a decoded digest, kind and board identity before grouping', () => {
  const rows: FirmwareHubView['firmware'] = [copy(1, null), copy(2, null), ...[3, 4].map(n => {
    const { imageDigest: _digest, ...row } = copy(n);
    return row;
  })];
  expect(groupBackups(rows)).toHaveLength(4);
});
