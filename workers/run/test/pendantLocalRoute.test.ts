import { expect, it } from 'vitest';
import { route } from '../src/routes.ts';
import { pairingHarness, PAIR_ROOM, type Side } from './pendantRouteHarness.ts';

async function setup(){
  const h=await pairingHarness();
  const ask=(side:Side='phone',kind='p',protocol='run-pendant.local.v2')=>{
    const token=side==='pc'?h.hash:h.join;
    const request=h.open(side,token,{'sec-websocket-protocol':protocol+', '+token},
      '/api/pendant/local/'+kind+'/'+PAIR_ROOM+'/'+side);
    if(side==='phone')request.headers.delete('origin');
    request.headers.delete('cookie');
    return request;
  };
  return {...h,ask};
}
it('isolates local offers and authenticates their owner',async()=>{
  const h=await setup();
  const pc=h.ask('pc');
  expect((await route(pc,h.env)).ok).toBe(false);
  pc.headers.set('cookie',h.cookie);
  expect((await route(pc,h.env)).ok).toBe(true);
  expect((await route(h.ask(),h.env)).ok).toBe(true);
  expect(h.forwarded.map(x=>x.name)).toEqual(Array(2).fill('v2:p:local:'+PAIR_ROOM));
  expect(h.forwarded[0]!.request.headers.has('x-account')).toBe(true);
  expect(h.forwarded[1]!.request.headers.has('x-account')).toBe(false);
});
it('never forwards a mixed-mode or non-staging request',async()=>{
  const h=await setup();
  for(const name of ['origin','authorization','cookie']){
    const req=h.ask();
    req.headers.set(name,'');
    expect((await route(req,h.env)).ok).toBe(false);
  }
  for(const RUN_ENV of ['production','development'])expect((await route(h.ask(),{...h.env,RUN_ENV})).status).toBe(404);
  expect((await route(h.ask('phone','s','run-pendant.v2'),h.env)).ok).toBe(false);
  const trial=h.ask();
  expect((await route(new Request(trial.url.replace('/local/','/'),trial),h.env)).ok).toBe(false);
  expect(h.forwarded).toHaveLength(0);
});
it('charges before lookup with separate address limits for offers and four reconnecting viewers',async()=>{
  const h=await setup();
  const now=()=>1800000000;
  for(const [kind,count] of [['p',30],['s',2000]] as const){
    for(let i=0;i<count;i++)expect((await route(h.ask('phone',kind),h.env,undefined,now)).ok).toBe(true);
    expect((await route(h.ask('phone',kind),h.env,undefined,now)).status).toBe(429);
  }
  expect(h.forwarded.length).toBe(2030);
},30000);
