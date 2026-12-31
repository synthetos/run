import { expect } from 'vitest';
import { readings } from './readings.ts';
import { fresh } from './primitives.ts';
import { EN_APPROVED, jobHarness, runUntil, start, writes, zigzag } from '../../../../packages/machine/test/jobHarness.ts';
import { jobProgress } from '../../src/workspace/views/jobStatusProgress.ts';
import { StopHistory } from '../../src/machine-worker/stopHistory.ts';
import { PendantStops } from '../../src/machine-worker/pendantStops.ts';
import { checkState } from '../../../../packages/pendant-wire/src/index.ts';
type Stop = Parameters<typeof checkState>[0];
type Send = (row:unknown)=>Promise<void>;

async function simulatedJob() {
  const build={fb:450.07,fv:0.97,hv:8,layout:10003};
  const manifest={...EN_APPROVED,builds:EN_APPROVED.builds.map(b=>({...b,fb:build.fb}))};
  const h = await jobHarness({device:{build},session:{manifest}});
  expect(h.session.snapshot.identity?.fb).toBe(450.07);
  await start(h,zigzag(60));
  return h;
}

// One job per simulated machine lifetime. Never opens a serial port.
export async function board(machine:number,nonce:string) {
  const h = await simulatedJob();
  let jobRun = 0;
  while (!jobRun) jobRun = new DataView(fresh(4).buffer).getUint32(0,true);
  let last = 0;
  function snapshot() {
    const job = h.session.snapshot.job;
    if (!job) throw new Error('Missing job');
    const state = h.session.state.job?.stopping ? 8 :
      job.phase === 'running' ? 3 : job.phase === 'paused' ? 4 : 11;
    const pct = jobProgress(job).pct;
    const data=readings(h);
    return {...data,valid:data.valid|8,state,jobRun,progress:pct === null ? null : pct*100};
  }
  async function advance() {
    expect(await runUntil(h,()=>{
      const row=snapshot();
      return (row.progress ?? 0)>last && row.feed>0 && (row.valid&1)!==0;
    })).toBe(true);
    const row = snapshot();
    if (row.progress === null) throw new Error('Missing progress');
    last = row.progress;
    return row;
  }
  const stopped = () => h.session.snapshot.job?.phase === 'stopped';
  const history = new StopHistory();
  let count = 0;
  const dispatcher=new PendantStops(history,{
    nonce,machine,lockName:'synthetos-machine:sim',jobRun:()=>jobRun,close:()=>{throw new Error('Protocol error');},
    write:async intent=>{
      const before=writes(h).length;
      const result=await h.session.stopWritten(intent);
      if(result===true){
        expect(writes(h).slice(before)).toContain('!');
        count++;
      }
      return result;
    },
  });
  async function stop(row:Stop,send:Send,onWritten?:()=>Promise<void>){
    await dispatcher.stop(row,async ack=>{
      await send(ack);
      if(ack.phase!==2) return;
      await onWritten?.();
      const held=()=>h.session.snapshot.base==='HELD' && snapshot().state===4;
      const end=row.action===4 && ack.applied===1;
      expect(await runUntil(h,end?stopped:held,5000)).toBe(true);
      await dispatcher.done(ack.opId,send);
    });
  }
  const replay=(row:Stop,send:Send)=>dispatcher.stop(row,send);
  async function idleAfterStop() {
    return runUntil(h,()=>stopped() && h.session.snapshot.base==='IDLE_UNHOMED' &&
      (readings(h).valid&1)!==0,5000);
  }
  return {advance,snapshot,stop,replay,stopped,idleAfterStop,phase:()=>h.session.snapshot.job?.phase,read:()=>readings(h),written:()=>count};
}
