import {workspaceRole} from '../src/machine-worker/workspaceRole.ts';
import {StopHistory} from '../src/machine-worker/stopHistory.ts';
import {tickPort} from '../src/machine-worker/pendant/tickPort.ts';
import {expect,it,vi} from 'vitest';
import {pack,unpack} from '../../../packages/pendant-wire/src/packing.ts';
import {MachineStopService} from '../src/machine-worker/stopService.ts';
import {ClockGuard} from '../src/machine-worker/pendant/clockGuard.ts';
import {TickBook} from '../src/machine-worker/pendant/ticks.ts';
import {runningBoard} from './qr/firstReport.ts';

const session='13'.repeat(16);
const keep={id:1,probe:37,tickSeq:0,challenge:[0,0]};
const ctx={channel:'rt',features:4,axes:7} as const;
function fixture(){
  const end=vi.fn(),release=vi.fn();
  const book=new TickBook({end,release});
  book.path(1,true);
  release.mockClear();
  return {book,end,release};
}
it('timestamps after processing, at most 25 times a second across generations',()=>{
  const {book}=fixture();
  const first=book.tick(1,37,0)!;
  expect(first).toMatchObject({id:64,tickSeq:1,probe:37});
  expect(first.challenge).toHaveLength(2);
  expect(book.echo(1,first,20)).toMatchObject({current:true,age:20,sentAt:0});
  book.raise();
  expect(book.echo(1,first,27)).toMatchObject({current:false,age:27});
  expect(book.tick(1,9,39)).toBeNull();
  for(let i=1;i<25;i++) expect(book.tick(1,9,40*i)?.tickSeq).toBe(i+1);
  expect(book.tick(1,9,999)).toBeNull();
  expect(book.echo(1,first,1999)?.age).toBe(1999);
  expect(book.echo(1,first,2000)).toBeNull();
});
it('ignores obsolete path callbacks, keeps quality through a generation and clears it on replacement',()=>{
  const {book,end}=fixture();
  const first=book.tick(1,4,50)!;
  book.echo(1,first,70);
  book.echo(1,first,72);
  book.raise();
  expect(book.samples(75)).toEqual([20]);
  book.path(2,false);
  book.path(3,true);
  book.path(1,true);
  expect(book.samples(90)).toEqual([]);
  expect(book.echo(3,first,90)).toBeNull();
  expect(book.tick(1,4,90)).toBeNull();
  expect(book.echo(1,{...first,tickSeq:999},90)).toBeNull();
  expect(end).not.toHaveBeenCalled();
  expect(book.tick(3,4,90)?.tickSeq).toBe(2);
});
it.each(['future','challenge'])('ends on a %s fault before another tick',mode=>{
  const {book,end,release}=fixture();
  const tick=book.tick(1,4,100)!;
  const wrong=[...tick.challenge];
  wrong[1]=wrong[1]!^1;
  book.echo(1,mode==='future'?{...tick,tickSeq:2}:{...tick,challenge:wrong},150);
  expect(release).toHaveBeenCalledOnce();
  expect(end).toHaveBeenCalledWith(8);
  expect(book.tick(1,4,200)).toBeNull();
});
it('checks both clocks before every event and disarms on a late timer even without a new frame',()=>{
  const release=vi.fn();
  const guard=new ClockGuard(release);
  guard.check(0,100);
  guard.check(50,350,0);
  expect(release).not.toHaveBeenCalled();
  guard.check(322,622,70);
  expect(release).toHaveBeenCalledTimes(1);
  guard.check(323,824);
  guard.check(525,825);
  expect(release).toHaveBeenCalledTimes(3);
  guard.check(524,826);
  expect(release).toHaveBeenCalledTimes(4);
});

it('answers Keep(0) on the private port only for the current direct rt path',async()=>{
  const h=await runningBoard();
  const service=new MachineStopService({session:h.session,instance:'local',channel:null,locks:null});
  const postMessage=vi.fn();
  const port={postMessage,close(){}} as unknown as MessagePort;
  await service.attachPhone(port);
  const send=(data:unknown)=>port.onmessage!({data} as MessageEvent);
  send({kind:'open',session,pendantId:'ef'.repeat(8),features:4,choices:1,n:1,clientKind:2});
  const path={kind:'path',session,pathGen:1,direct:true,relay:true};
  const bytes=pack({...ctx,from:'phone'},[keep]);
  const frame={kind:'records',session,pathGen:1,channel:'rt',bytes};
  send(frame);
  send(path);
  send({...frame,channel:'relay'});
  expect(postMessage).not.toHaveBeenCalled();
  send(frame);
  const result=postMessage.mock.calls[0]![0];
  expect(result).toMatchObject({kind:'send',session,pathGen:1,class:'state',channel:'rt'});
  expect(unpack({...ctx,from:'pc'},result.bytes)).toMatchObject([{id:64,tickSeq:1,probe:37}]);
  send({...path,pathGen:2,direct:false});
  send(frame);
  expect(postMessage).toHaveBeenCalledOnce();
});
it('invalidates on a page stop before dispatch, never on jog release or renewed contact',async()=>{
  const h=await runningBoard();
  const port=tickPort(h.session);
  const post=vi.fn(()=>true);
  port.receive({kind:'open',session,pendantId:'ef'.repeat(8),features:4,choices:1,n:1,clientKind:3},post);
  const raise=vi.spyOn(TickBook.prototype,'raise');
  const hold=vi.spyOn(h.session,'feedhold');
  try{
    workspaceRole.intent(h.session,'feedhold');
    expect(raise).toHaveBeenCalledBefore(hold);
    raise.mockClear();
    for(const command of [{op:'jogRenew',owner:'workspace',holdId:'one'},{op:'jogRelease'}] as const){
      workspaceRole.extra({v:3,kind:'motion',command},h.session,()=>null);
    }
    expect(raise).not.toHaveBeenCalled();
    workspaceRole.intent(h.session,'stopJob');
    expect(raise).toHaveBeenCalledOnce();
  }finally{raise.mockRestore();hold.mockRestore();}
});
it('raises once for a stop across both delivery routes',()=>{
  const history=new StopHistory();
  const raise=vi.fn();
  history.onNewStop=raise;
  const row={v:1,kind:'stop-request',action:'pause',id:'one'} as const;
  const first=history.begin(row,'mill',vi.fn());
  history.begin(row,'mill',vi.fn(),'port');
  first!(true);
  history.begin(row,'mill',vi.fn());
  expect(raise).toHaveBeenCalledOnce();
});
it('checks the clocks before Keep and clears evidence on freeze, resume and discarded',async()=>{
  const h=await runningBoard();
  vi.useFakeTimers();
  const clear=vi.spyOn(TickBook.prototype,'clear');
  const port=tickPort(h.session);
  const post=vi.fn((_row:unknown)=>true);
  const frame={kind:'records',session,pathGen:1,channel:'rt',records:[keep]} as const;
  try{
    port.receive({kind:'open',session,pendantId:'ef'.repeat(8),features:4,choices:1,n:1,clientKind:2},post);
    port.receive({kind:'path',session,pathGen:1,direct:true,relay:true},post);
    clear.mockClear();
    vi.setSystemTime(Date.now()+201);
    port.receive({...frame,records:[keep]},post);
    expect(clear).toHaveBeenCalledOnce();
    expect(post).not.toHaveBeenCalled();
    for(const event of ['freeze','resume','discarded'] as const) port.receive({kind:'page',event},post);
    expect(clear).toHaveBeenCalledTimes(4);
    port.receive({...frame,records:[keep]},post);
    expect(post).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(50);
    port.receive({...frame,records:[{...keep,tickSeq:2}]},post);
    expect(post.mock.calls.map(args=>args[0])).toMatchObject([{kind:'send'},{kind:'close',reason:8}]);
  }finally{port.dispose();clear.mockRestore();vi.useRealTimers();}
});
it('retires the current path on a same-generation disconnect and ignores a late open',()=>{
  const {book,release}=fixture();
  const first=book.tick(1,1,0)!;
  book.echo(1,first,20);
  book.path(1,false);
  expect(release).toHaveBeenCalledOnce();
  expect(book.samples(21)).toEqual([]);
  book.path(1,true);
  book.path(1,false);
  expect(release).toHaveBeenCalledOnce();
  expect(book.tick(1,2,50)).toBeNull();
  book.path(2,true);
  expect(book.tick(2,3,100)?.probe).toBe(3);
});

it('checks quality during silence, checks the timer deadline and cancels on close',async()=>{
  const h=await runningBoard();
  vi.useFakeTimers();
  const check=vi.spyOn(ClockGuard.prototype,'check');
  const quality=vi.spyOn(TickBook.prototype,'quality');
  const deadline=vi.fn();
  const port=tickPort(h.session,deadline);
  const post=vi.fn(()=>true);
  try{
    port.receive({kind:'open',session,pendantId:'ef'.repeat(8),features:4,choices:1,n:1,clientKind:2},post);
    port.receive({kind:'path',session,pathGen:1,direct:true,relay:true},post);
    quality.mockClear();
    const due=performance.now()+20;
    vi.advanceTimersByTime(20);
    expect(check.mock.calls.at(-1)?.[2]).toBe(due);
    expect(deadline).toHaveBeenLastCalledWith(due);
    expect(quality).toHaveBeenCalledOnce();
    port.receive({kind:'close',session,reason:1},post);
    check.mockClear();
    vi.advanceTimersByTime(100);
    expect(check).not.toHaveBeenCalled();
  }finally{port.dispose();quality.mockRestore();check.mockRestore();vi.useRealTimers();}
});

it('runs no clock checks for a relay-only book before or after a direct path',async()=>{
  const h=await runningBoard();
  vi.useFakeTimers();
  const check=vi.spyOn(ClockGuard.prototype,'check');
  const port=tickPort(h.session);
  const post=vi.fn(()=>true);
  const path={kind:'path',session,pathGen:1,relay:true} as const;
  try{
    port.receive({kind:'open',session,pendantId:'ef'.repeat(8),features:4,choices:1,n:1,clientKind:2},post);
    check.mockClear();
    vi.advanceTimersByTime(40);
    expect(check).not.toHaveBeenCalled();
    port.receive({...path,direct:true},post);
    check.mockClear();
    vi.advanceTimersByTime(20);
    expect(check).toHaveBeenCalledOnce();
    port.receive({...path,direct:false},post);
    check.mockClear();
    vi.advanceTimersByTime(40);
    expect(check).not.toHaveBeenCalled();
  }finally{port.dispose();check.mockRestore();vi.useRealTimers();}
});
