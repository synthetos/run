import { expect, it } from 'vitest';
import { LAG_AMBER_MS, LAG_RED_MS } from '../../../packages/machine/src/dro.ts';
import { connect } from './loopback/pc.ts';
import { localRelay } from './loopback/relay.ts';
import { board } from './loopback/board.ts';
import { digest } from '../src/cloud/pendantV2/crypto.ts';
import fixtures from '../../../packages/pendant-wire/test/fixtures/pendant-v2.json' with { type:'json' };

const sample = (id:number) => fixtures.valid.find(v => v.value.id === id)!.value;
const info = (machine:number,seq:number)=>({...sample(71),machine,seq,name:'TinyG',length:5,
  limitsKnown:0,minX:0,minY:0,minZ:0,maxX:0,maxY:0,maxZ:0,lagMs:LAG_AMBER_MS,staleMs:LAG_RED_MS});
const key = process.env.PENDANT_TEST_KEY;

it('projects the simulated board position and programmed feed from Run',async()=>{
  const fake = await board(7,'1234567890123456');
  const first = await fake.advance();
  const second = await fake.advance();
  expect(first.valid & 3).toBe(3);
  expect(second.valid & 3).toBe(3);
  expect(second.feed).toBe(3000000);
  expect([first.x,first.y]).not.toEqual([second.x,second.y]);
  const send=async()=>{};
  await fake.stop({id:4,opId:1,machine:7,action:1,target:0},send);
  expect(fake.read()).toMatchObject({feed:0});
  await fake.stop({id:4,opId:2,machine:7,action:4,target:second.jobRun},send);
  expect(await fake.idleAfterStop()).toBe(true);
  expect(fake.read().valid & 1).toBe(1);
  expect(fake.read().valid & 2).toBe(0);
});

it('replays the pending phase while the original delivery has not finished',async()=>{
  const fake = await board(7,'1234567890123456');
  await fake.advance();
  const row = {id:4,opId:1,machine:7,action:1,target:0};
  const phases:number[] = [];
  const send = async (reply:unknown) => { phases.push((reply as {phase:number}).phase); };
  const pending = fake.stop(row,send);
  await fake.stop(row,send);
  await pending;
  expect(phases).toEqual([1,1,2,3]);
  expect(fake.written()).toBe(1);
});

it('a stop during the check of a start is written, confirmed after rest, and its end replayed',async()=>{
  const fake = await board(7,'1234567890123456');
  expect(fake.phase()).toBe('checking');
  const row = {id:4,opId:1,machine:7,action:4,target:fake.snapshot().jobRun};
  const phases:number[] = [];
  const send = async (reply:unknown) => { phases.push((reply as {phase:number}).phase); };
  await fake.stop(row,send);
  await fake.stop(row,send);
  expect(phases).toEqual([1,2,3,3]);
  expect(fake.written()).toBe(1);
  expect(fake.phase()).toBe('stopped');
});

it.skipIf(!key)('pairs with Dart, reconnects and answers its authenticated probe', async () => {
  const viaHost=process.env.PENDANT_HOST_SIM==='1';
  const pc = await connect(key!,viaHost ? localRelay : undefined);
  try {
    const hash = await digest(new TextEncoder().encode('synthetos-machine:loopback'));
    const machine = new DataView(hash.buffer).getUint32(0,true);
    const keep = await pc.read(1);
    expect(keep.probe).toBe(42);
    await pc.send(info(machine,1), {
      ...sample(65),machine,probe:keep.probe,valid:256,state:2,links:2,
    });
    if (viaHost) {
      expect(pc.relay?.grants).toMatchObject({id:68,caps:7,gen:1});
      expect(pc.relay?.accepts('relay',18)).toBe(false);
      expect(pc.relay?.accepts('relay',4)).toBe(true);
    }
    await pc.send(pc.relay?.grants ?? {...sample(68),caps:7});
    const fake = await board(machine,pc.nonce);
    for (const seq of [2,3]) {
      const probe = (await pc.read(1)).probe;
      const snapshot = await fake.advance();
      expect(snapshot.state).toBe(3);
      await pc.send(info(machine,seq), {
        ...sample(65),seq,machine,probe,links:2,...snapshot,
      });
    }
    await fake.stop(await pc.read(4),pc.send);
    expect(fake.snapshot().state).toBe(4);
    await fake.replay(await pc.readCopy(),pc.send);
    expect(fake.written()).toBe(1);
    const held = (await pc.read(1)).probe;
    await pc.send(info(machine,4), {
      ...sample(65),seq:4,machine,probe:held,links:2,...fake.snapshot(),
    });
    await fake.stop(await pc.read(4),pc.send);
    expect(fake.stopped()).toBe(true);
    expect(fake.written()).toBe(2);
    expect((await pc.read(36)).reason).toBe(1);
    if (viaHost) {
      pc.close();
      const next=await pc.reconnect(localRelay);
      try {
        expect(next.nonce).not.toBe(pc.nonce);
        expect(next.relay?.grants).toMatchObject({caps:7});
        const probe=(await next.read(1)).probe;
        expect(await fake.idleAfterStop()).toBe(true);
        await next.send(info(machine,1),{...sample(65),seq:1,machine,probe,links:2,
          ...fake.read(),state:2,jobRun:0,progress:0});
        expect((await next.read(36)).reason).toBe(1);
        expect(fake.written()).toBe(2);
      } finally {next.close();}
    }
  } finally {
    pc.close();
  }
}, 40000);

it('downgrades a stale target to Pause and never ends the current job',async()=>{
  const fake = await board(7,'1234567890123456');
  await fake.advance();
  const replies:unknown[] = [];
  await fake.stop({id:4,opId:1,machine:7,action:4,target:0},async row=>{replies.push(row);});
  expect(replies.at(-1)).toMatchObject({phase:3,applied:2});
  expect(fake.snapshot().state).toBe(4);
  expect(fake.stopped()).toBe(false);
});
