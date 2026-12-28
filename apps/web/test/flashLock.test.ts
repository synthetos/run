import { expect, it, vi } from 'vitest';
import { MachineWorkerHost } from '../src/machine-worker/host.ts';

it('restores the board lock before the worker acknowledges the command', async () => {
  const host = new MachineWorkerHost({ kind: 'fake', request: async () => null });
  const restore = vi.spyOn(host.flash, 'restoreLock');
  const command = { op: 'lock', boardId: 'board-one', baseline: { xvm: 600 } } as const;
  const reply = await host.handle({ v: 3, kind: 'flash', command });
  expect(restore).toHaveBeenCalledExactlyOnceWith(command.boardId, command.baseline);
  expect(reply).toEqual({ v: 3, ok: true, kind: 'flash' });
});
