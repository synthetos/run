import {expect,it,vi} from 'vitest';
import {TickBook} from '../src/machine-worker/pendant/ticks.ts';
import {LinkQuality} from '../src/machine-worker/pendant/linkQuality.ts';

const none={hold:false,wheel:false,command:false};
const all={hold:true,wheel:true,command:true};
const samples=(age:number)=>Array<number>(20).fill(age);

it.each([
  [100,all],[101,{...all,hold:false}],[200,{...all,hold:false}],
  [201,{...none,command:true}],[1000,{...none,command:true}],[1001,none],
] as const)('uses nearest-rank p95 at %i ms', (age,expected)=>{
  const link=new LinkQuality();
  const values=samples(age);
  values[0]=1500;
  expect(link.observe(values.slice(1),0)).toEqual(none);
  expect(link.observe(values,50)).toEqual(expected);
});

it('requires continuous recovery independently and resets on any unknown window',()=>{
  const q=new LinkQuality();
  expect(q.observe(samples(53),0)).toEqual(all);
  expect(q.observe(samples(1200),1)).toEqual(none);
  q.observe(samples(66),50);
  expect(q.observe(samples(67),2049)).toEqual(none);
  expect(q.observe(samples(67),2050)).toEqual({...all,hold:false});
  q.observe(samples(66),2100);
  q.observe([],4099);
  expect(q.observe(samples(66),4100)).toEqual(none);
  expect(q.observe(samples(66),6099)).toEqual(none);
  expect(q.observe(samples(66),6100)).toEqual(all);
});

it('counts only unique verified echoes, retires authority on expiry even without a timer and starts a new path empty',()=>{
  const release=vi.fn();
  const book=new TickBook({release,end:vi.fn()});
  book.path(1,true);
  for(let i=0;i<20;i++){
    const now=i*50;
    const tick=book.tick(1,i,now)!;
    book.echo(1,tick,now+40);
    book.echo(1,tick,now+41);
    expect(book.quality(now+41)).toEqual(i===19 ? all : none);
  }
  book.raise();
  expect(book.quality(1000)).toEqual(all);
  const last=book.tick(1,45,1900)!;
  release.mockClear();
  expect(book.quality(2039)).toEqual(all);
  expect(book.echo(1,last,2040)?.current).toBe(false);
  expect(book.quality(2040)).toEqual(none);
  expect(release).toHaveBeenCalledOnce();
  book.path(2,true);
  expect(book.samples(2050)).toHaveLength(0);
  expect(book.quality(2050)).toEqual(none);
});

it('withdraws Hold on a slow echoed frame before dispatching the frame',()=>{
  const release=vi.fn();
  const book=new TickBook({release,end:vi.fn()});
  book.path(1,true);
  for(let i=0;i<19;i++) book.echo(1,book.tick(1,i,i*50)!,i*50+35);
  book.echo(1,book.tick(1,20,1000)!,1110);
  expect(book.quality(1110)).toEqual(all);
  const second=book.tick(1,21,1150)!;
  release.mockClear();
  expect(book.echo(1,second,1260)?.current).toBe(false);
  expect(book.quality(1260)).toEqual({...all,hold:false});
  expect(release).toHaveBeenCalledOnce();
});

it('counts outstanding echoes at their current age against each separate deadline',()=>{
  const book=new TickBook({release:vi.fn(),end:vi.fn()});
  book.path(1,true);
  for(let i=0;i<40;i++){
    const tick=book.tick(1,i,i*50)!;
    if(i%2===0) book.echo(1,tick,i*50+30);
  }
  expect(book.quality(1999)).toEqual(none);
});

it.each(['reset','path'])('carries recovery debt across %s until a continuous clean two seconds',event=>{
  const book=new TickBook({release:vi.fn(),end:vi.fn()});
  book.path(1,true);
  for(let i=0;i<20;i++) book.echo(1,book.tick(1,i,i*50)!,i*50+30);
  expect(book.quality(1000)).toEqual(all);
  for(let i=0;i<4;i++) book.tick(1,i,1000+i*50);
  expect(book.quality(1280).hold).toBe(false);
  const path=event==='path'?2:1;
  if(path===2) book.path(path,true);
  else book.clear();
  for(let i=0;i<60;i++){
    const now=1300+i*50;
    book.echo(path,book.tick(path,i,now)!,now+30);
    expect(book.quality(now+30).hold).toBe(i===59);
  }
});

it.each([100,200,1000])('pending probes at %i ms cannot dilute a measured breach of that limit',limit=>{
  const measured=samples(30);
  measured[0]=measured[1]=limit+1;
  const quality=new LinkQuality().observe(measured,2000,samples(limit));
  expect(quality[limit===100?'hold':limit===200?'wheel':'command']).toBe(false);
});
