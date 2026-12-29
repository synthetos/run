import { expect, it, vi } from 'vitest';
import { refreshAccount } from '../src/live/account.ts';

function stalled(_url: string, options: RequestInit) {
  return new Promise<Response>((_resolve, reject) => {
    options.signal?.addEventListener('abort', () => reject(new Error('timeout')));
  });
}

it('bounds a hung account check and treats timeout as unavailable', async () => {
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
  vi.stubGlobal('fetch', stalled);
  try {
    const pending = refreshAccount();
    expect(timeout).toHaveBeenCalledWith(10_000);
    deadline.abort();
    expect((await pending).status).toBe('unavailable');
  } finally {
    timeout.mockRestore();
    vi.unstubAllGlobals();
  }
});
