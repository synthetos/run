import { it, expect } from 'vitest';
import { Receiver } from '../src/receiver.ts';
import { header, type Transform } from '../src/frames.ts';
import { pack, type Context } from '../src/packing.ts';
const cmd = { from:'phone', channel:'cmd', axes:7, features:1 } as const;
const relay = {...cmd,channel:'relay'} as const;
function frame(n:number) {
  const bytes = new Uint8Array(90);
  const prefix=header(n);
  if(typeof prefix==='string')throw new Error(prefix);
  bytes.set(prefix);
  return bytes;
}
function plain(n:number) {
  const bytes = pack(cmd,[{id:6,cmdId:n+1}]);
  if (!bytes) throw new Error();
  return bytes;
}
function harness(open: Transform, fail=false) {
  const seen: string[] = [];
  const rx = new Receiver(open, {
    deliver(records, channel, pathGen) {
      if (fail) throw new Error();
      seen.push([records[0]?.cmdId,channel,pathGen].join('/'));
    },
    end(){seen.push('end');},
  });
  const send = (n:number,c:Context=cmd) => rx.receive(c,8,frame(n));
  return {rx,seen,send};
}
it('drops oversized input before opening or joining a pending decrypt and reports local close',async()=>{
  const reasons:string[]=[];
  let calls=0;
  const rx=new Receiver(async()=>{calls++;return plain(0);},{
    deliver(){},end(reason){reasons.push(reason);},
  });
  await rx.receive(cmd,1,new Uint8Array(2017));
  expect(calls).toBe(0);
  expect(reasons).toEqual([]);
  await rx.receive(cmd,1,frame(0));
  expect(calls).toBe(1);
  rx.close();
  expect(reasons).toEqual(['LocalClose']);
});

it('bounds a stalled channel at one relay burst, including in-flight work',async()=>{
  const reasons: string[] = [];
  const seen: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  const rx = new Receiver(async () => {
    if (++calls === 1) await gate;
    return plain(0);
  }, {
    deliver(_records, channel) { seen.push(channel); },
    end(reason) { reasons.push(reason); },
  });
  const pending = Array.from({ length: 100 }, (_, n) => rx.receive(cmd, 1, frame(n)));
  await rx.receive(relay, 1, frame(100));
  expect(seen).toEqual(['relay']);
  expect(reasons).toEqual([]);
  const extra = rx.receive(cmd, 1, frame(101));
  expect(reasons).toEqual(['ApplicationError']);
  release();
  await Promise.all([...pending, extra]);
  expect(calls).toBe(2);
  expect(seen).toEqual(['relay']);
});

it('returns each queue slot when the frame settles', async () => {
  const { send, seen } = harness(async () => plain(0));
  for (let n = 0; n < 201; n++) await send(0);
  await send(1);
  expect(seen).toEqual(['1/cmd/8', '1/cmd/8']);
});

it('P21 chains by channel, marking only after decrypt and checking the window again',async()=>{
  for (const race of [0,1024]) {
    const calls:number[]=[];
    let release: (() => void) | undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const {send,seen}=harness(async iv=>{
      const n=new DataView(iv.buffer).getUint32(8);
      calls.push(n);
      if(calls.length===1) await gate;
      return plain(n);
    });
    const a=send(0);
    const b=send(1);
    await send(race,relay);
    expect(calls).toEqual([0,race]);
    if (typeof release === 'function') release();
    await Promise.all([a,b]);
    await send(0);
    await send(1);
    expect(seen).toEqual([(race+1)+'/relay/8','2/cmd/8']);
    expect(calls).toEqual([0,race,1]);
  }
});
it('accepts the forward boundary but ends on a larger jump',async()=>{
  const {send,seen}=harness(async()=>plain(0));
  await send(0);
  await send(65536);
  await send(131073);
  await send(1);
  expect(seen).toEqual(['1/cmd/8','1/cmd/8','end']);
});
it('ends exactly once on auth, header, application or plaintext failure and suppresses queued work',async()=>{
  for(const failure of ['auth','header','app','plain']){
    const {rx,send,seen}=harness(async()=>{
      if(failure==='auth')throw new Error();
      return failure==='plain'?new Uint8Array(64):plain(0);
    },failure==='app');
    await Promise.all([rx.receive(cmd,8,failure==='header'?new Uint8Array():frame(0)),send(1)]);
    expect(seen).toEqual(['end']);
  }
});
it('closes before another path can deliver after authentication fails',async()=>{
  const {send,seen}=harness(async iv=>{
    if(iv[11]===0) throw new Error();
    return plain(1);
  });
  await Promise.all([send(0),send(1,relay)]);
  expect(seen).toEqual(['end']);
});

it('a throwing teardown observer cannot reject the channel tail or deliver later frames', async () => {
  const seen: string[] = [];
  const rx = new Receiver(async () => plain(1), {
    deliver() { seen.push('delivered'); },
    end() { seen.push('end'); throw new Error('observer'); },
  });
  await Promise.all([rx.receive(cmd,8,new Uint8Array()), rx.receive(cmd,8,frame(1))]);
  await rx.receive(cmd,8,frame(2));
  expect(seen).toEqual(['end']);
});

it('suppresses in-flight completions on teardown',async()=>{
  const {rx,send,seen}=harness(async()=>{rx.close();return plain(0);});
  await send(0);
  rx.close();
  expect(seen).toEqual(['end']);
});
