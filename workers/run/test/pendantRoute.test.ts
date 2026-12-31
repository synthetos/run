import { expect, it } from 'vitest';
import { route } from '../src/routes.ts';
import { harness, upgrade } from './pendantRouteHarness.ts';

it.each(['on','v2','off'])('refuses the retired unprefixed upgrades in mode %s',async PENDANT=>{
  const h=await harness({PENDANT,PENDANT_SUBJECT_KEY:Buffer.alloc(32,5).toString('base64url')});
  for(const side of ['pc','phone'] as const){
    const token=side==='pc'?h.hash:h.join;
    const response=await route(upgrade(side,token,{cookie:h.cookie}),h.env);
    expect(response.status).toBe(404);
  }
  expect(h.forwarded).toEqual([]);
  expect(h.sql.prepare('SELECT * FROM login_rate').all()).toEqual([]);
});
