import { afterEach, beforeEach, expect, it } from 'vitest';
import { activeJob, activeJobStore, reviseJob, SEED_JOB } from '../src/workspace/jobModel.ts';
import { currentFile, type OpenFile } from '../src/workspace/fileBridge.ts';
import { plannedJob, sendWithPlan } from '../src/workspace/zeroAdoption.ts';
import { liveModel, snap, view } from './jobFixtures.ts';

const file = { projectId:null,fileId:null,name:'work.nc',size:10,hash:'a'.repeat(64) };
const point = {x:3,y:4,z:5};
const snapshot = (extra = {}) => snap({missingSwitchAxes:[], ...extra});
const success = snapshot({notices:{change:{kind:'done',at:12,workZero:point}}});
const command = {op:'setZero',axes:['x']} as const;
const plan = () => plannedJob(activeJob.peek())?.placement.plannedZero;
beforeEach(() => {
  activeJobStore.value.value = reviseJob(SEED_JOB, { file });
  currentFile.value = { name:file.name,bytes:new Uint8Array(10),preview:{} } as OpenFile;
});
afterEach(() => {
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
