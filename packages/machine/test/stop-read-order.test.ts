import { expect,it } from 'vitest';
import { start,runUntil,writes,zigzag } from './jobHarness.ts';
import { model } from './jobLayerHarness.ts';
import { liftBoard } from './liftHarness.ts';

// Reference captured on the approved train without phone control and lift, same 450.09 simulator.
it.each(['idle','stopped','failed'])('unchanged reads with phone control off, %s',async phase=>{
  const h=await liftBoard({liftBuilds:null});
  if(phase!=='idle'){
    await start(h,zigzag(60));
    await runUntil(h,()=>h.session.state.job?.phase==='running');
    await h.run(500);
  }
  const trace:string[]=[];
  const at=h.clock.now();
  let seen=writes(h).length;
  if(phase==='failed') model(h).injectLimitSwitch(1);
  if(phase==='stopped') expect(h.session.stopJob().allowed).toBe(true);
  for(let ms=0;ms<3000;ms++){
    await h.run(ms===0?0:1);
    const all=writes(h);
    for(;seen<all.length;seen++) trace.push(`${h.clock.now()-at} ${all[seen]}`);
  }
  expect(h.session.state.job?.phase??'idle').toBe(phase);
  expect(trace.join('\n')).toMatchSnapshot();
});

it('with phone control the fresh feed read goes before the offsets after a stop',async()=>{
  const h=await liftBoard({liftBuilds:null,phoneControl:true});
  await start(h,zigzag(60));
  await runUntil(h,()=>h.session.state.job?.phase==='running');
  await h.run(500);
  expect(h.session.stopJob().allowed).toBe(true);
  await runUntil(h,()=>h.session.state.job?.phase==='stopped',3000,1);
  expect(h.session.snapshot.overrides?.standing.feed).toBeNull();
  const from=writes(h).length;
  await h.run(1500);
  const lines=writes(h).slice(from);
  expect(lines.indexOf('{"mfo":null}')).toBeGreaterThanOrEqual(0);
  expect(lines.indexOf('{"mfo":null}')).toBeLessThan(lines.indexOf('{"coor":null}'));
  expect(h.session.snapshot.overrides?.standing.feed).toBe(100);
});
