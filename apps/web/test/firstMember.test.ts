import { afterEach, expect, it, vi } from 'vitest';
import { watchAccount } from '../src/live/account.ts';
import { documentBoundary, storageReady } from '../src/memberScope.ts';

afterEach(() => vi.unstubAllGlobals());

function pendingResponse() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>(finish => { resolve = finish; });
  return { promise, resolve };
}

it('a superseded initial response cannot release theme and live startup before binding', async () => {
  const events = new EventTarget();
  vi.stubGlobal('window', events);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  const first = pendingResponse();
  const next = pendingResponse();
  vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(next.promise));
  storageReady.value = false;
  const load = vi.fn();
  const start = vi.fn();
  const ready = watchAccount(documentBoundary(() => false, load, vi.fn())).then(start);
  events.dispatchEvent(new Event('focus'));
  first.resolve(Response.json({ account: null }));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(load).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
  next.resolve(Response.json({ account: { subject: 'alice' } }));
  await ready;
  expect(load).toHaveBeenCalledOnce();
  expect(storageReady.value).toBe(true);
});
