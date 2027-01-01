import {w12} from '@synthetos/safety';
import {refreshPosition} from './refreshPosition.ts';
import {expect,it,vi} from 'vitest';
import {jobHarness,runUntil,start,writes,zigzag} from './jobHarness.ts';

const closing=['M5','M9','G90'];
async function stopped(lost:string[],wait=9500){
  const h=await jobHarness({rxm:0});
  await start(h,zigzag(30));
  await runUntil(h,()=>(h.session.state.job?.reportedLine??0)>0);
  const startAt=h.clock.now(),at:number[]=[];
  const send=h.endpoint.hostWrite.bind(h.endpoint);
  const missing=new Set(lost);
  vi.spyOn(h.endpoint,'hostWrite').mockImplementation(bytes=>{
    const line=new TextDecoder().decode(bytes).trim();
    if(closing.includes(line)) at.push(h.clock.now()-startAt);
    // Loss on the wire means the board cannot send this answer.
    if(!missing.delete(line)) send(bytes);
  });
  const from=writes(h).length;
  expect(h.session.stopJob().allowed).toBe(true);
  await h.run(wait);
  const tail=()=>writes(h).slice(from).filter(line=>['!','%',...closing].includes(line));
  return {h,tail,at};
}
it.each(['M5','M9','G90','M5 M9','M5 G90','M9 G90','M5 M9 G90'])('continues after lost %s and recovers on Stop job',async lines=>{
  const {h,tail,at}=await stopped(lines.split(' '));
  expect(tail()).toEqual(['!','%',...closing]);
  expect(h.session.snapshot.job?.phase).toBe('stopped');
  expect(h.session.snapshot.overlays).toContain('FAULT');
  expect(h.session.snapshot.fault?.detail).toBe('The machine did not answer a command. Press Stop job, then acknowledge the fault.');
  expect(h.session.snapshot.job?.message).toBe(h.session.snapshot.fault?.detail);
  expect(h.session.state.motion).toBeNull();
  expect(h.session.request({intent:'ackFault'})).toMatchObject({
    allowed:false, reason:'Stop not confirmed.',remedy:'Press Stop job, then acknowledge the fault.',
  });
  for(let i=0;i<2;i++){
    const gap=at[i+1]!-at[i]!;
    if(lines.split(' ').includes(closing[i]!)){
      expect(gap).toBeGreaterThanOrEqual(2000);
      expect(gap).toBeLessThan(2100); // one timeout and two complete polls
    }else expect(gap).toBeLessThan(100);
  }
  expect(h.session.stopJob().allowed).toBe(true);
  await h.run(3000);
  expect(tail().slice(-5)).toEqual(['!','%',...closing]);
  expect(h.session.state.expected.some(e=>e.stopBarrier)).toBe(false);
  expect(h.session.snapshot.fault?.detail).toBe('The machine did not answer a command. Acknowledge the fault.');
  expect(h.session.snapshot.job?.message).toBe(h.session.snapshot.fault?.detail);
  expect(h.session.request({intent:'ackFault'}).allowed).toBe(true);
  await h.run(2000);
  expect(h.session.snapshot.overlays).not.toContain('FAULT');
  expect(h.session.snapshot.job?.message).toBe('The job ended. The machine did not answer a command.');
});
it('permits disconnect after all closing answers are lost',async()=>{
  const {h}=await stopped(closing);
  expect(h.session.request({intent:'disconnect'}).allowed).toBe(true);
});
it('keeps the normal stop timing and bytes',async()=>{
  const {tail,at}=await stopped([]);
  expect(tail()).toEqual(['!','%',...closing]);
  expect(at.map(t=>Math.round(t*1000))).toEqual([203847,207806,211806]);
});
it.each(['M2','M30'])('normal %s ends without a separate closing sequence',async end=>{
  const h=await jobHarness();
  const from=await start(h,zigzag(2).replace('M30',end));
  await runUntil(h,()=>h.session.snapshot.job?.phase==='done',30000);
  expect(h.session.snapshot.job?.phase).toBe('done');
  expect(writes(h).slice(from).filter(line=>closing.includes(line))).toEqual([]);
});

it.each(['G91 G1','G90'])('a tool-change jog lost before the board sees %s still ends the job',async missing=>{
  const h=await jobHarness({rxm:1});
  await start(h,'G21 G90\nG1 X2 F600\nT1 M6\nG1 X0\nM30');
  expect(await runUntil(h,()=>h.session.snapshot.job?.phase==='toolChange',20000)).toBe(true);
  await refreshPosition(h);
  const send=h.endpoint.hostWrite.bind(h.endpoint);
  let dropped=false;
  vi.spyOn(h.endpoint,'hostWrite').mockImplementation(bytes=>{
    if(!dropped && new TextDecoder().decode(bytes).includes(missing)) dropped=true;
    else send(bytes);
  });
  expect(h.session.request({intent:'jog',axes:{z:1},distanceMm:1,feed:600}).allowed).toBe(true);
  await h.run(5000);
  expect(dropped).toBe(true);
  expect(h.session.snapshot.job?.phase).toBe('stopped');
  expect(h.session.snapshot.overlays).toContain('FAULT');
  expect(h.session.state.motion).toBeNull();
  expect(writes(h).filter(line=>['!','%',...closing].includes(line)).slice(-5)).toEqual(['!','%',...closing]);
});

it('does not offer acknowledgment on the job card when link loss brings W12 back',async()=>{
  const {h}=await stopped(['M5']);
  h.endpoint.disconnect();
  await h.run(50);
  expect(h.session.snapshot.fault?.detail).toBe(w12());
  expect(h.session.snapshot.job?.message).toBe(w12());
});

it.each(['M5','M9','G90'])('offers only an actionable remedy every 50 ms through a lost %s and a second Stop job',async line=>{
  const {h}=await stopped([line],0);
  const warning="The spindle and coolant may still be on: use your E-stop or the controller's own stop.";
  const sentence='The machine did not answer a command.';
  const stop=sentence+' Press Stop job, then acknowledge the fault.';
  const ack=sentence+' Acknowledge the fault.';
  function expectNotices(text:string,retry:boolean){
    const {notices,job}=h.session.snapshot;
    const output=line!=='G90' && (!retry || h.session.state.motion!==null);
    expect(notices.motion?.text).toBe(output ? warning : text);
    if(output) expect(notices.adviseEstop).toBe(true);
    expect(job?.message).toBe(output && !retry && h.session.state.motion ? warning : text);
  }
  async function timeline(ms:number,retry=false){
    const changes:string[]=[];
    for(let at=0;at<ms;at+=50){
      await h.run(50);
      const {fault}=h.session.snapshot;
      if(!fault) continue;
      const text=fault.detail;
      expectNotices(text,retry);
      if(text===w12()) continue;
      if(text!==changes.at(-1)) changes.push(text);
      const {motion,job:active}=h.session.state;
      if(motion || active?.stopping){
        expect(text).toBe(sentence);
        expect(h.session.ackFault().allowed).toBe(false);
      }
    }
    return changes;
  }
  expect(await timeline(9500)).toEqual(line==='G90' ? [stop] : [sentence,stop]);
  expect(h.session.ackFault().allowed).toBe(false);
  expect(h.session.stopJob().allowed).toBe(true);
  expect(await timeline(2000,true)).toEqual([sentence,ack]);
  expect(h.session.ackFault().allowed).toBe(true);
  expect(h.session.snapshot.fault?.detail).toBe(sentence);
  await h.run(2000);
  expect(h.session.snapshot.fault).toBeNull();
});
