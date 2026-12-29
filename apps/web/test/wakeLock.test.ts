import { expect, it, vi } from 'vitest';
import { ScreenLock, expertOverride } from '../src/machine-worker/wakeLock.ts';

function sentinel() {
  return Object.assign(new EventTarget(), { released: false, release: vi.fn(async () => {}) });
}

it('acquires on review, checks actual release at start, stays armed through running and releases at end', async () => {
  const first = sentinel();
  const second = sentinel();
  const request = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  const lock = new ScreenLock(request);
  await lock.arm();
  expect(lock.held()).toBe(true);
  first.released = true;
  expect(lock.held()).toBe(false);
  first.dispatchEvent(new Event('release'));
  expect(lock.status.value).toBe('OFF');
  await lock.visible();
  expect(lock.held()).toBe(true);
  lock.running(true);
  lock.disarm();
  expect(lock.held()).toBe(true);
  lock.running(false);
  expect(second.release).toHaveBeenCalledTimes(1);
  expect(lock.status.value).toBeNull();
});

it('does not retain a lock from an abandoned review or reacquire after termination', async () => {
  const late = sentinel();
  const request = vi.fn(async () => late);
  const lock = new ScreenLock(request);
  const pending = lock.arm();
  lock.disarm();
  await pending;
  await lock.visible();
  expect(request).toHaveBeenCalledTimes(1);
  expect(late.release).toHaveBeenCalledOnce();
  expect(lock.held()).toBe(false);
});

it('denial and absence leave the start gate closed, retry can succeed', async () => {
  const lock = new ScreenLock(vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(sentinel()));
  await lock.arm();
  expect(lock.held()).toBe(false);
  await lock.arm();
  expect(lock.held()).toBe(true);
  const missing = new ScreenLock(() => { throw new TypeError(); });
  await missing.arm();
  expect(missing.status.value).toBe('OFF');
  expect(expertOverride(false, 'NO WAKE LOCK')).toBe(false);
  expect(expertOverride(true, 'no wake lock')).toBe(false);
  expect(expertOverride(true, 'NO WAKE LOCK')).toBe(true);
});

it('keeps the review lock when Start is refused for another reason', async () => {
  const active = sentinel();
  const lock = new ScreenLock(async () => active);
  await lock.arm();
  lock.running(true);
  lock.refused();
  expect(lock.held()).toBe(true);
  lock.disarm();
  expect(active.release).toHaveBeenCalledOnce();
});

it.each(['FAULT', 'LOST'])('%s ends a running lock and a ready review can acquire again', async overlay => {
  const active = sentinel();
  const lock = new ScreenLock(vi.fn().mockResolvedValueOnce(active).mockResolvedValueOnce(sentinel()));
  await lock.arm();
  lock.running(true);
  lock.observe('running', [overlay]);
  expect(active.release).toHaveBeenCalledOnce();
  expect(lock.status.value).toBeNull();
  await lock.arm();
  expect(lock.held()).toBe(true);
});
