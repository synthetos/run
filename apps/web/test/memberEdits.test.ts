import { expect, it, vi } from 'vitest';
import { documentBoundary } from '../src/memberScope.ts';
import { stored, storedBinding } from '../src/workspace/storage.ts';
import { withProjects } from '../src/projects/browserStore.ts';

it('rejects stale editor callbacks before entering any library writer or project mutation', async () => {
  const reload = vi.fn();
  const accept = documentBoundary(() => true, () => {}, reload);
  accept('alice');
  const save = vi.fn(() => true);
  const edits = ['tools.v2', 'materials.v2', 'machines'].map(name => {
    const store = stored(name, [], Array.isArray);
    storedBinding(name)!.connect(save);
    return () => store.set([]);
  });
  expect(accept('bob')).toBe(false);
  expect(reload).not.toHaveBeenCalled();
  for (const edit of edits) edit();
  expect(save).not.toHaveBeenCalled();
  const change = vi.fn(async () => {});
  await expect(withProjects(change)).rejects.toThrow('This account session has ended.');
  expect(change).not.toHaveBeenCalled();
});
