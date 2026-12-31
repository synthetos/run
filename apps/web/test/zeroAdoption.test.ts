import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { activeJob, activeJobStore, reviseJob, plannedZero, SEED_JOB } from '../src/workspace/jobModel.ts';
import { currentFile, type OpenFile } from '../src/workspace/fileBridge.ts';
import { plannedJob, sendWithPlan } from '../src/workspace/zeroAdoption.ts';
import { fileKey } from '../src/preview/gcodeList.ts';
import { stepPassed } from '../src/workspace/passedSteps.ts';
import { savePlan } from '../src/workspace/jobUi.ts';
import { runZeroCheck, setupPlan } from '../src/workspace/zeroPlan.ts';
import { job, liveModel, snap, view } from './jobFixtures.ts';

const file = { projectId:null,fileId:null,name:'work.nc',size:10,hash:'a'.repeat(64) };
const point = {x:3,y:4,z:5};
const snapshot = (extra = {}) => snap({missingSwitchAxes:[], ...extra});
const success = snapshot({notices:{change:{kind:'done',at:12,workZero:point}}});
const command = {op:'setZero',axes:['x','y','z']} as const;
const plan = () => plannedJob(activeJob.peek())?.placement.plannedZero;
beforeEach(() => {
  activeJobStore.value.value = reviseJob(SEED_JOB, { file });
  currentFile.value = { name:file.name,bytes:new Uint8Array(10),preview:{hash:file.hash,bytes:new Uint8Array(10)} } as OpenFile;
});
afterEach(() => {
  vi.unstubAllGlobals();
  currentFile.value = null;
  activeJobStore.value.value = null;
});

it.each(['lost trust','connection','new epoch','file'])('does not revive a session plan after %s', async reason=>{
  const {model}=liveModel(snapshot());
  await sendWithPlan(model,async()=>null,command);
  model.live.value=view(snapshot({notices:{change:{kind:'pending',at:11}}}));
  expect(plan()).toBeNull();
  model.live.value=view(success);
  expect(plan()).toEqual(point);
  expect(activeJob.peek()?.placement.plannedZero).toBeNull();
  if(reason==='file') currentFile.value=null;
  else model.live.value=view(reason==='connection'?null:snapshot(reason==='lost trust'?{overlays:['UNKNOWN']}:{epoch:2}));
  model.live.value=view(success);
  expect(plan()).toBeNull();
});

it('ignores refusals, unrelated readbacks and old receipts',async()=>{
  const {model}=liveModel(success);
  await sendWithPlan(model,async()=> 'refused',command);
  expect(plan()).toBeNull();
  await sendWithPlan(model,async()=>null,command);
  expect(plan()).toBeNull();
  model.live.value=view(snapshot({notices:{change:{kind:'done',at:15}}}));
  model.live.value=view(success);
  expect(plan()).toBeNull();
});


it('Z alone leaves the stock XY intact and C31 still applies to an old board XY',async()=>{
  const {model}=liveModel(snapshot());
  await sendWithPlan(model,async()=>null,{op:'setZero',axes:['z']});
  model.live.value=view(success);
  expect(plan()).toEqual({...plannedZero(SEED_JOB),z:5});
  expect(stepPassed(activeJob.peek()!, 'zero')).toBe(true);
  expect(runZeroCheck(point,null,setupPlan(plannedJob(activeJob.peek())!, point),true).state).toBe('differs');
});

it('adds X, Y and Z separately, ignoring later unrequested readback changes',async()=>{
  const {model}=liveModel(snapshot());
  const expected = {...plannedZero(SEED_JOB)};
  for (const axis of ['x','y','z'] as const) {
    await sendWithPlan(model,async()=>null,{op:'setZero',axes:[axis]});
    const workZero = {x:91,y:92,z:93,[axis]:point[axis]};
    model.live.value=view(snapshot({notices:{change:{kind:'done',at:20+point[axis],workZero}}}));
    expected[axis]=point[axis];
    expect(plan()).toEqual(expected);
  }
});

it.each(['tempOffset','setPosition','selectCoord'] as const)('never adopts from %s',async op=>{
  const {model}=liveModel(snapshot());
  await sendWithPlan(model,async()=>null,op==='selectCoord'?{op,system:1}:{op,axes:['x']});
  model.live.value=view(success);
  expect(plan()).toBeNull();
});

it.each(['toolChange','running'] as const)('does not pin a Z set during %s',async phase=>{
  const {model}=liveModel(snapshot({job:job({phase,startedAt:2})}));
  await sendWithPlan(model,async()=>null,{op:'setZero',axes:['z']});
  model.live.value=view(success);
  expect(plan()).toBeNull();
});

it('retains untouched axes of a file-specific saved plan ahead of the stock point',async()=>{
  const values = new Map<string,string>();
  vi.stubGlobal('localStorage', {
    getItem: (k:string)=>values.get(k) ?? null,
    setItem: (k:string,v:string)=>values.set(k,v),
  });
  const key = fileKey(file.name, currentFile.peek()!.bytes, file.hash);
  expect(savePlan(key,{x:12,y:15,z:-1})).toBe(true);
  const {model}=liveModel(snapshot());
  await sendWithPlan(model,async()=>null,{op:'setZero',axes:['z']});
  model.live.value=view(success);
  expect(plan()).toEqual({x:12,y:15,z:5});
});

it('retains both X and Y when Y is accepted during the X read-back', async () => {
  const { model } = liveModel(snapshot());
  await sendWithPlan(model, async () => null, { op: 'setZero', axes: ['x'] });
  model.live.value = view(snapshot({ notices: { change: { kind: 'pending', at: 10 } } }));
  await sendWithPlan(model, async () => null, { op: 'setZero', axes: ['y'] });
  model.live.value = view(snapshot({ notices: { change: { kind: 'pending', at: 11 } } }));
  expect(plan()).toBeNull();
  model.live.value = view(success);
  expect(plan()).toEqual({ ...plannedZero(SEED_JOB), x: point.x, y: point.y });
});
