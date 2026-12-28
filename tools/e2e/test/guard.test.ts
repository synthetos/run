import type { APIRequestContext } from '@playwright/test';
import { expect, it } from 'vitest';
import { guardRequestContext } from '../src/guard.ts';

const origin = 'http://127.0.0.1:8790';

it.each([
  [303, 'GET', undefined],
  [307, 'POST', 'sample'],
  [308, 'POST', 'sample'],
] as const)('follows a local %i through the guarded API context', async (status, method, body) => {
  const requests: unknown[] = [];
  const context = {
    async fetch(url: string, options: { method: string; data?: string; maxRedirects: number }) {
      requests.push([url, options.method, options.data, options.maxRedirects]);
      return { status: () => requests.length === 1 ? status : 200, headers: () => ({ location: '/result' }) };
    },
  } as unknown as APIRequestContext;
  const response = await guardRequestContext(context, origin).post('/start', { data: 'sample' });
  expect(response.status()).toBe(200);
  expect(requests).toEqual([[origin + '/start', 'POST', 'sample', 0], [origin + '/result', method, body, 0]]);
});
