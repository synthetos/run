import {TinyGEdgeNextModel} from '@synthetos/testkit';
import {w12} from '@synthetos/safety';
import {expect,it,vi} from 'vitest';
import {jobHarness,runUntil,start,writes} from './jobHarness.ts';
import {refreshPosition} from './refreshPosition.ts';

// Let the controller execute the actual line. Drop just its response,
// preserving all pushed status and queue reports.
async function change(miss:string){
  let armed=false,dropped=false;
  const decode=new TextDecoder();
  const original=TinyGEdgeNextModel.prototype.attach;
  const spy=vi.spyOn(TinyGEdgeNextModel.prototype,'attach').mockImplementation(function(this:TinyGEdgeNextModel,io){
    original.call(this,{...io,transmit(bytes){
      if(armed && !dropped && decode.decode(bytes).startsWith('{"r":')){
        dropped=true;
        return;
      }
      io.transmit(bytes);
    }});
  });
  const h=await jobHarness({rxm:1}).finally(()=>spy.mockRestore());
  const begin=await start(h,'G21 G91\nG1 X2 F600\nT1 M6\nG1 X3\nM30');
  expect(await runUntil(h,()=>h.session.snapshot.job?.phase==='toolChange')).toBe(true);
  const job=h.session.state.job!;
  expect(job.acked).toBe(job.next);
  expect(job.next).toBe(job.toolChange?.index);
  expect(h.session.state.expected.some(e=>e.purpose==='job')).toBe(false);
  const file=()=>writes(h).slice(begin).filter(l=>l.startsWith('N'));
  expect(file()).toEqual(['N1 G21 G91','N2 G1 X2 F600']);
  expect(writes(h).slice(begin).filter(l=>['M5','M9'].includes(l))).toEqual(['M5','M9']);
  await refreshPosition(h);
  const from=writes(h).length;
  const send=h.endpoint.hostWrite.bind(h.endpoint);
  vi.spyOn(h.endpoint,'hostWrite').mockImplementation(bytes=>{
    const line=decode.decode(bytes).trim();
    if(miss==='travel'?line.includes('G91 G1'):line===miss) armed=true;
    send(bytes);
  });
  return {h,file,tail:()=>writes(h).slice(from),dropped:()=>dropped};
}

const cases=['step','hold'] as const;
const stopLines=['!','%','M5','M9','G90'];
const jog=(kind:typeof cases[number])=>({intent:'jog',axes:{z:1},distanceMm:kind==='step'?1:null,
  owner:'workspace',holdId:'one',feed:600} as const);

it.each(cases)('keeps the ordinary %s at the drained card and restores G91',async kind=>{
  const {h,tail}=await change('none');
  expect(h.session.request(jog(kind)).allowed).toBe(true);
  await h.run(5000);
  expect(h.session.state.motion).toBeNull();
  expect(h.session.snapshot.job?.phase).toBe('toolChange');
  expect(tail().filter(l=>['G91',...stopLines].includes(l))).toEqual(kind==='step'?['G91']:['!','%','G91']);
});

it.each(cases.flatMap(kind=>['travel','G91'].flatMap(loss=>[false,true].map(press=>({kind,loss,press})))))(
  '$kind lost $loss, Stop job pressed before timeout $press',async({kind,loss,press})=>{
    const {h,tail,file,dropped}=await change(loss);
    expect(h.session.request(jog(kind)).allowed).toBe(true);
    expect(await runUntil(h,dropped,3000)).toBe(true);
    const before=tail().length;
    if(press) expect(h.session.stopJob().allowed).toBe(true);
    await h.run(5000);
    expect(h.session.snapshot.overlays).toContain('FAULT');
    expect(h.session.state.motion).toBeNull();
    expect(h.session.snapshot.job).toMatchObject({phase:'stopped',stoppedAt:{line:2},
      message:'The job ended. The machine did not answer a command.'});
    expect(h.session.state.expected.some(e=>e.stopBarrier)).toBe(false);
    expect(h.session.snapshot.fault?.detail).not.toBe(w12());
    expect(h.session.snapshot.notices.motion?.text).not.toBe(w12());
    expect(h.session.request({intent:'resume'}).allowed).toBe(false);
    const end=tail().slice(before).filter(l=>stopLines.includes(l));
    expect(end[0]).toBe('!');
    expect(end.filter(l=>l!=='!')).toEqual(stopLines.slice(1));
    expect(h.session.ackFault().allowed).toBe(true);
    await h.run(2000);
    expect(h.session.snapshot.overlays).not.toContain('FAULT');
    expect(h.session.request({intent:'resume'}).allowed).toBe(false);
    expect(file()).toHaveLength(2);
  });

it.each(['M5','M9'].flatMap(line=>[false,true].map(press=>({line,press}))))(
  'keeps the pre-card $line timeout on the output fault path, Stop pressed $press',async({line,press})=>{
  const h=await jobHarness({rxm:1});
  const send=h.endpoint.hostWrite.bind(h.endpoint);
  let dropped=false;
  vi.spyOn(h.endpoint,'hostWrite').mockImplementation(bytes=>{
    if(!dropped && new TextDecoder().decode(bytes).trim()===line) dropped=true;
    else send(bytes);
  });
  await start(h,'G21 G90\nG1 X2 F600\nT1 M6\nG1 X0\nM30');
  expect(await runUntil(h,()=>dropped)).toBe(true);
  expect(h.session.snapshot.job?.phase).toBe('outputsOff');
  if(press) expect(h.session.stopJob().allowed).toBe(true);
  await h.run(2100);
  expect(h.session.snapshot.job?.phase).toBe('failed');
  if (press) {
    expect(h.session.snapshot.job?.message).toContain('queue cleared, spindle and coolant off');
    expect(writes(h).slice(-100)).toContain('M9');
  } else {
    expect(h.session.snapshot.job?.message).toContain('use your E-stop');
    expect(h.session.snapshot.notices.adviseEstop).toBe(true);
  }
});

it('does not repeat the flush when Stop job loses its M9 answer during a tool-change jog',async()=>{
  const {h,tail,dropped}=await change('M9');
  expect(h.session.request(jog('hold')).allowed).toBe(true);
  expect(await runUntil(h,()=>tail().some(line=>line.includes('G91 G1')))).toBe(true);
  expect(h.session.stopJob().allowed).toBe(true);
  expect(await runUntil(h,dropped)).toBe(true);
  await h.run(5000);
  expect(tail().filter(line=>stopLines.includes(line) && line!=='!')).toEqual(['%','M5','M9','G90']);
  expect(h.session.snapshot.overlays).toContain('FAULT');
  expect(h.session.snapshot.job?.phase).toBe('stopped');
  expect(h.session.state.motion).toBeNull();
});

it('keeps W12 first and asks for no action during the automatic tool-change flush',async()=>{
  const {h,dropped}=await change('travel');
  expect(h.session.request(jog('step')).allowed).toBe(true);
  expect(await runUntil(h,dropped,3000)).toBe(true);
  expect(await runUntil(h,()=>h.session.snapshot.fault!==null,3000)).toBe(true);
  expect(h.session.snapshot.fault?.detail).toBe(w12());
  expect(await runUntil(h,()=>h.session.state.motion?.phase==='flush',1000,5)).toBe(true);
  expect(h.session.state.expected.some(e=>e.stopBarrier) || h.session.state.unflushedLossEpoch===h.session.state.epoch).toBe(true);
  const {fault,notices}=h.session.snapshot;
  expect(fault?.detail).toBe('The machine did not answer a command.');
  expect(notices.motion?.text).toBe(fault?.detail);
  expect(h.session.ackFault().allowed).toBe(false);
  expect(await runUntil(h,()=>h.session.state.motion===null,2000)).toBe(true);
  expect(h.session.snapshot.fault?.detail).toBe('The machine did not answer a command. Acknowledge the fault.');
  expect(h.session.ackFault().allowed).toBe(true);
});

it('a lost setup G21 at the tool card sends no travel and leaves the card for an explicit Resume',async()=>{
  const {h,tail,file,dropped}=await change('G21');
  expect(h.session.request(jog('step')).allowed).toBe(true);
  await h.run(8000);
  expect(dropped()).toBe(true);
  expect(tail().filter(l=>/^[GM]/.test(l))).toEqual(['G21','G91']);
  expect(h.session.snapshot.job?.phase).toBe('toolChange');
  expect(h.session.snapshot.fault).toBeNull();
  expect(h.session.state.motion).toBeNull();
  expect(file()).toHaveLength(2);
});
