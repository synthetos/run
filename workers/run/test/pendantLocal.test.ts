import { expect, it, vi } from 'vitest';
import { roomFor } from '../src/pendantProtocol.ts';
import { joinPair } from './pendantHarness.ts';
import local from './pendantLocal.ts';

it.each(['p','s'])('forwards local %s phone upgrades only with matching proof and no origin', async kind => {
  const { join, hash } = await joinPair();
  const room = await roomFor(hash);
  const fetch = vi.fn(async (_request: Request) => new Response(null,{status:204}));
  const idFromName = vi.fn((name:string)=>name);
  const env = { PENDANT_ROOMS:{idFromName, get:()=>({fetch})} };
  const url = 'http://127.0.0.1:39726/api/pendant/'+kind+'/'+room+'/phone';
  const headers = {upgrade:'websocket','sec-websocket-protocol':'run-pendant.v2, '+join};
  for (const request of [
    new Request(url.replace('127.0.0.1','example.com'), {headers}),
    new Request(url.replace('/'+kind+'/','/unknown/'), {headers}),
    new Request(url, {headers:{...headers, origin:'http://localhost'}}),
    new Request(url, {headers:{...headers, origin:'http://127.0.0.1:39729'}}),
    new Request(url, {headers:{...headers,'sec-websocket-protocol':'run-pendant.v2, '+hash}}),
  ]) expect((await local.fetch(request,env)).status).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
  expect((await local.fetch(new Request(url,{headers}),env)).status).toBe(204);
  expect(idFromName).toHaveBeenCalledExactlyOnceWith('v2:'+kind+':'+room);
  expect(new URL(fetch.mock.calls[0]![0].url).pathname).toBe('/'+kind+'/phone');
  expect(fetch.mock.calls[0]?.[0].headers.get('x-pendant-token')).toBe(hash);
});
