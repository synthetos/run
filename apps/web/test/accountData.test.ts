import { expect, it, vi } from 'vitest';
import { accountDataFetch } from '../src/cloud/accountData.ts';
import { recordsClient } from '../src/cloud/recordsClient.ts';
import { filesClient } from '../src/cloud/filesClient.ts';

const hash = 'a'.repeat(64);
it('keeps the owner on every record and file method including reads and retries', async () => {
  const recheck = vi.fn();
  const calls: string[] = [];
  const send = accountDataFetch('usr_alice', recheck, async (url, init) => {
    const headers = new Headers(init.headers);
    calls.push(init.method + ' ' + url.split('/')[2]);
    expect(headers.get('X-Synthetos-Subject')).toBe('usr_alice');
    if (init.method !== 'GET') expect(headers.get('X-Synthetos-Request')).toBe('1');
    return Response.json({ error: 'subject_mismatch' }, { status: 409 });
  });
  const records = recordsClient(send);
  const files = filesClient(send);
  const signal = () => new AbortController().signal;
  for (const request of [
    () => records.list('project', signal()), () => records.put('project', 'p', null, {}, signal()),
    () => records.archive('project', 'p', 1, signal()), () => files.list(signal()),
    () => files.get(hash, signal()), () => files.put(hash, new Blob(), signal()),
    () => files.remove(hash, signal()), () => files.remove(hash, signal()),
  ]) await expect(request()).rejects.toMatchObject({ name: 'AbortError' });
  expect(calls).toEqual(['GET records', 'PUT records', 'DELETE records', 'GET files', 'GET files', 'PUT files', 'DELETE files', 'DELETE files']);
  expect(recheck).toHaveBeenCalledTimes(8);
});
it('leaves ordinary conflicts and file cleanup rules alone', async () => {
  const recheck = vi.fn();
  const send = accountDataFetch('usr_alice', recheck, async url =>
    Response.json({ error: url.includes('/files/') ? 'in_use' : 'conflict', current: null }, { status: 409 }));
  const { signal } = new AbortController();
  await expect(recordsClient(send).put('project', 'p', 1, {}, signal)).rejects.toMatchObject({ status: 409, current: null });
  await filesClient(send).remove(hash, signal);
  expect(recheck).not.toHaveBeenCalled();
});
