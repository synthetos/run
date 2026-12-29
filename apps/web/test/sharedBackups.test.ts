import { expect, it, vi } from 'vitest';
import { bindMember } from '../src/memberScope.ts';
import { openRepository } from '../src/firmware/store.ts';

it('workspace and standalone update open the same pre-account recovery database', async () => {
  const open = vi.fn(() => { throw new Error('record only'); });
  for (const subject of [null, 'alice', 'bob']) {
    bindMember(subject);
    await expect(openRepository({ open } as unknown as IDBFactory)).rejects.toThrow('record only');
  }
  expect(open.mock.calls).toEqual(Array(3).fill(['run-backups', 1]));
});
