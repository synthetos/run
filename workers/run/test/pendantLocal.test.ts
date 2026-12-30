import { expect, it, vi } from 'vitest';
import { roomFor } from '../src/pendantProtocol.ts';
import { joinPair } from './pendantHarness.ts';
import local from './pendantLocal.ts';

it('only forwards local session upgrades with a matching proof and no browser origin', async () => {
  const { join, hash } = await joinPair();
  const room = await roomFor(hash);
  const fetch = vi.fn(async (_request: Request) => new Response(null,{status:204}));
  const env = { PENDANT_ROOMS:{idFromName:(name:string)=>name, get:()=>({fetch})} };
  const url = 'http://127.0.0.1:39726/api/pendant/s/'+room+'/phone';
  const headers = {upgrade:'websocket','sec-websocket-protocol':'run-pendant.v2, '+join};
  for (const request of [
    new Request(url.replace('127.0.0.1','example.com'), {headers}),
    new Request(url.replace('/s/','/p/'), {headers}),
    new Request(url, {headers:{...headers, origin:'http://localhost'}}),
    new Request(url, {headers:{...headers,'sec-websocket-protocol':'run-pendant.v2, '+hash}}),
  ]) expect((await local.fetch(request,env)).status).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
  expect((await local.fetch(new Request(url,{headers}),env)).status).toBe(204);
  expect(fetch.mock.calls[0]?.[0].headers.get('x-pendant-token')).toBe(hash);
});
