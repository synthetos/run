import { expect, it } from 'vitest';
import { restoreChanges, settingsSchemaFor } from '@synthetos/schema';
import { mappedRestore } from '../src/machine-worker/mappedRestore.ts';

const stock = Object.fromEntries([...settingsSchemaFor('tinyg-440').table.tokens.values()]
  .filter(t => t.persist).map(t => [t.token, 1]));
it.each([['xsn', 7, 1], ['1po', 2, 0], ['1mi', 16, 8], ['1ma', 6, 0], ['xsv', 0, 500]] as const)(
  'retains %s as a blocking difference even with a complete 440 backup', (key, value, current) => {
    const result = mappedRestore('tinyg-en', { ...stock, [key]: value }, { ...stock, [key]: current }, { fb: 450.07, sourceFb: 440.20 });
    expect(result.diff.changes).toContainEqual({ key, value });
    expect(result.kept).toEqual([]);
  });
it('never removes a non-tuning change from the normal restore plan', () => {
  const baseline = Object.fromEntries(Object.keys(stock).map(key => [key, -12345]));
  const before = restoreChanges('tinyg-en', baseline, stock, 450.07);
  const after = mappedRestore('tinyg-en', baseline, stock, { fb: 450.07, sourceFb: 440.20 });
  expect(before.changes.length).toBeGreaterThan(60);
  expect(after.diff.changes).toEqual(expect.arrayContaining(before.changes.filter(c => !/^[xyzabc](jd|jm|vm|fr|ra)$/.test(c.key))));
});
it.each([undefined, null, 450.07])('does not infer migration from shape, source %s', source => {
  const result = mappedRestore('tinyg-en', { ...stock, bjd: 0 }, { ...stock, bjd: 0.05 }, { fb: 450.07, sourceFb: source });
  expect(result.diff.changes).toContainEqual({ key: 'bjd', value: 0 });
});
it('names both values for a verified migration', () => {
  const result = mappedRestore('tinyg-en', { ...stock, bjd: 0 }, { ...stock, bjd: 0.05 }, { fb: 450.07, sourceFb: 440.20 });
  expect(result.kept).toEqual(['bjd (backup 0, board 0.05)']);
});

it('requires the exact original local backup for a legacy obligation, even if reserved later', async () => {
  const { legacySource, recordedSource } = await import('../src/machine-worker/restoreSource.ts');
  const { settingsRecord } = await import('../src/firmware/store.ts');
  const file = { takenAt: 'earlier', board: { id: 'B', fb: 440.20, dialect: 'tinyg-440' }, units: { unit: 1 }, tokens: stock } as Parameters<typeof settingsRecord>[0];
  const record = settingsRecord(file, 'before-update');
  const p = { boardId: 'B', baseline: stock, backupId: record.id, at: 'later', unit: 1 };
  expect(legacySource(p, record)).toBe(440.20);
  expect(legacySource(p)).toBeNull();
  for (const patch of [{ unit: 0 }, { boardId: 'other' }, { backupId: 'other' }, { baseline: { ...stock, xsn: 7 } }]) {
    expect(legacySource({ ...p, ...patch }, record)).toBeNull();
  }
  expect(legacySource(p, settingsRecord(file, 'import'))).toBeNull();
  expect(legacySource(p, { ...record, dialect: 'tinyg-en' })).toBeNull();
  expect(await recordedSource({ ...p, sourceFb: null })).toBeNull();
});
