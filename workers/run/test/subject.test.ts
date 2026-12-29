import { expect, it } from 'vitest';
import { route } from '../src/routes.ts';
import { accountEnv, SESSION_COOKIE } from './accountHarness.ts';

const file = 'files/' + 'a'.repeat(64);
function setup() {
  const { env, actors, origin } = accountEnv('staging');
  const validate = env.ACCOUNTS!.validateSession;
  const bob = Buffer.alloc(32, 2).toString('base64url');
  let cookie = SESSION_COOKIE;
  env.ACCOUNTS!.validateSession = async token => {
    const session = await validate(token);
    return session && token === bob ? { ...session, sub: 'usr_bob' } : session;
  };
  function request(path: string, method: string, subject?: string) {
    const headers = new Headers({ cookie, origin, 'x-synthetos-request': '1' });
    if (subject !== undefined) headers.set('X-Synthetos-Subject', subject);
    const record = path.startsWith('records/');
    if (record) headers.set('content-type', 'application/json');
    const body = method === 'GET' ? undefined : record ? JSON.stringify(method === 'PUT' ? { parent_rev: null, content: {} } : { parent_rev: 1 }) : 'abc';
    return route(new Request(origin + '/api/' + path, { method, headers, ...(body === undefined ? {} : { body }) }), env);
  }
  return { actors, request, switchTo: (user: string) => { cookie = user === 'bob' ? '__Host-run_sid=' + bob : user === 'alice' ? SESSION_COOKIE : ''; } };
}

it.each([['records/project', 'GET'], ['records/project/p', 'PUT'], ['records/project/p', 'DELETE'],
  ['files', 'GET'], [file, 'GET'], [file, 'PUT'], [file, 'DELETE']] as const)('rejects stale %s %s before touching account storage', async (path, method) => {
  const { actors, request, switchTo } = setup();
  switchTo('bob');
  const response = await request(path, method, 'usr_alice');
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'subject_mismatch' });
  expect(actors).toEqual([]);
});

it('authenticates first, accepts old pages and matching subjects, and checks the cookie again on retry', async () => {
  const { actors, request, switchTo } = setup();
  switchTo('');
  expect((await request('records/project', 'GET', 'usr_bob')).status).toBe(401);
  switchTo('alice');
  const create = () => request('records/project/p', 'PUT', 'usr_alice');
  expect(await (await create()).json()).toMatchObject({ error: 'conflict' });
  switchTo('bob');
  expect(await (await create()).json()).toEqual({ error: 'subject_mismatch' });
  for (const subject of [undefined, 'usr_bob']) expect((await request('files', 'GET', subject)).status).toBe(200);
  expect((await request('files', 'GET', '')).status).toBe(409);
  expect(actors.map(actor => actor.userId)).toEqual(['usr_alice', 'usr_bob', 'usr_bob']);
});
