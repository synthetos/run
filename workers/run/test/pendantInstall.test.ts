import {readFileSync} from 'node:fs';
import {expect,it,vi} from 'vitest';
import worker from '../src/index.ts';
import {pendantStores as shared} from '@synthetos/contracts';
import {installPage} from '../src/pendantInstall.ts';
import {pendantStores} from '../src/pendantStores.ts';

it('offers the same store listings as the computer',()=>{
  expect(pendantStores).toEqual(shared);
});

const host='https://staging.run.synthetos.com';
const env={RUN_ENV:'staging',ASSETS:{fetch:vi.fn(async()=>new Response('other'))}};
it('serves a static, no-referrer install page only at the staging camera path',async()=>{
  const res=await worker.fetch(new Request(host+'/p/?ignored=private#secret'),env);
  expect(res.status).toBe(200);
  expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  expect(res.headers.get('cache-control')).toBe('no-store');
  const html=await res.text();
  expect(html).toContain('Open the Run Pendant app on your phone and scan the code again.');
  expect(html).toContain('It is not in the App Store yet.');
  expect(html).not.toMatch(/<script|<form|<a |private|secret|api\/pendant/i);
  const head=await worker.fetch(new Request(host+'/p/',{method:'HEAD'}),env);
  expect(head.status).toBe(200);
  expect(await head.text()).toBe('');
  expect((await worker.fetch(new Request(host+'/p/',{method:'POST'}),env)).status).toBe(404);
  expect(await (await worker.fetch(new Request(host+'/p/'),{...env,RUN_ENV:'production'})).text()).toBe('other');
});

it('draws the approved run wordmark, never typed text',()=>{
  const html=installPage();
  const mark=readFileSync(new URL('../../../apps/web/src/brand/run-wordmark.svg',import.meta.url),'utf8');
  const shapes=[...mark.matchAll(/ (?:d|cx|cy|r|viewBox|stroke-width|stroke-dasharray)="[^"]*"/g)].map(([part])=>part);
  expect(shapes.length).toBeGreaterThan(8);
  const header=/<header>.*<\/header>/s.exec(html)![0];
  for(const shape of shapes) expect(header).toContain(shape);
  expect(header).toContain('aria-label="Run"');
  expect(header.replace(/<[^>]*>/g,' ').trim()).toBe('Synthetos');
  expect(header).not.toMatch(/style=|href=/);
});

it.each([[false,false],[true,false],[false,true],[true,true]])('only configured stores: Apple %s Google %s',(a,g)=>{
  const html=installPage({apple:a?'https://apps.apple.com/app/id123':'',
    google:g?'https://play.google.com/store/apps/details?id=test':''});
  expect(html.includes('>App Store</a>')).toBe(a);
  expect(html.includes('>Google Play</a>')).toBe(g);
  expect(html.includes('not in the App Store')).toBe(!a&&!g);
  expect(html.match(/rel="noreferrer"/g)?.length??0).toBe(Number(a)+Number(g));
});
