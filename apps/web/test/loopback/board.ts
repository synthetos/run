import { expect } from 'vitest';
import { readings } from './readings.ts';
import { fresh } from './primitives.ts';
import { EN_APPROVED, jobHarness, runUntil, start, writes, zigzag } from '../../../../packages/machine/test/jobHarness.ts';
import { jobProgress } from '../../src/workspace/views/jobStatusProgress.ts';
import { StopHistory } from '../../src/machine-worker/stopHistory.ts';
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

function receipts(machine:number) {
  const latest = new Map<number,{row:Stop;ack:Stop}>();
  function validate(row:Stop) {
    const {action,opId,target} = row;
    if (row.id!==4 || typeof opId!=='number' || row.machine!==machine ||
        (action!==1 && action!==4)) throw new Error('Outside test scope');
    const previous = latest.get(opId);
    if (previous && (previous.row.action!==action || previous.row.target!==target)) {
      throw new Error('Changed repeat');
    }
    return {action,opId,previous};
  }
  async function replay(row:Stop,send:Send) {
    const {previous}=validate(row);
    if (!previous) throw new Error('Missing original request');
    await send(previous.ack);
  }
  return {latest,validate,replay};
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
  const {latest,validate,replay}=receipts(machine);
  async function stop(row:Stop,send:Send,onWritten?:()=>Promise<void>) {
    const {action,opId,previous} = validate(row);
    if (previous) return send(previous.ack);
    const fallback = checkState(row,null,jobRun)==='asPause';
    const end = action===4 && !fallback;
    const id = 'p.'+nonce+'.'+opId;
    const ack = {id:66,opId,applied:fallback?2:1};
    const publish = (phase:number) => {
      const current = {...ack,phase,applied:phase===1?0:ack.applied};
      latest.set(opId,{row,ack:current});
      return send(current);
    };
    let accepted = false;
    const reply = history.begin({v:1,kind:'stop-request',id,action:end?'stopJob':'pause'},
      String(machine),a=>{accepted=a.accepted===true;});
    if (reply) {
      const before = writes(h).length;
      const receipt = h.session.stopWritten(end?'stopJob':'feedhold');
      await publish(1);
      const result = await receipt;
      reply(result);
      if (result==='not-needed') return publish(5);
      if (!accepted) return publish(4);
      expect(writes(h).slice(before)).toContain('!');
      count++;
      await publish(2);
      await onWritten?.();
      const held = () => h.session.snapshot.base==='HELD' && snapshot().state===4;
      expect(await runUntil(h,end?stopped:held,5000)).toBe(true);
    } else {
      throw new Error('History out of sync');
    }
    await publish(3);
  }
  async function idleAfterStop() {
    return runUntil(h,()=>stopped() && h.session.snapshot.base==='IDLE_UNHOMED' &&
      (readings(h).valid&1)!==0,5000);
  }
  return {advance,snapshot,stop,replay,stopped,idleAfterStop,read:()=>readings(h),written:()=>count};
}
