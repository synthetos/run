import { expect, it } from 'vitest';
import { rig, sim } from './firmwareRig.ts';

const start = { v: 3, kind: 'job', command: { op: 'start', breakpoints: [],
  confirm: { unhomed: true, workZero: true, spindle: true, travel: null } } };

it('requires unloading a checked file before boot and drops that check across connections', async () => {
  const r = rig();
  await r.connect();
  const session = r.host.session;
  const load = { op:'load', name:'cut.nc', text:'G21 G90\nG1 X1 F100\nM30\n', c22:false };
  expect(await r.call({v:3,kind:'job',command:load})).toMatchObject({ok:true});
  await r.until(()=>session.snapshot.job?.phase==='ready');
  expect(session.snapshot.job?.phase).toBe('ready');
  expect(await r.call({v:3,kind:'flash',command:{op:'checkFlash'}})).toMatchObject({
    ok:false,message:'Something else is in progress: a move, a job or a settings write.',
  });
  expect(await r.call({v:3,kind:'close'})).toMatchObject({ok:true});
  await r.connect();
  expect(session.snapshot.job).toBeNull();
  expect(await r.call(start)).toMatchObject({ok:false,message:'No job is loaded and checked.'});
});

it('refuses Start once the worker accepts a firmware update',async()=>{
  const r=rig();
  await r.connect();
  const x=await sim('update');
  const command={op:'begin',source:{kind:'release',hv:99,fb:x.fb,file:x.file},hex:x.hex,
    sha256:x.sha256,settingsBackup:'saved',baseline:{st:1},recovery:false};
  expect(await r.call({v:3,kind:'flash',command})).toMatchObject({ok:true});
  expect(await r.call(start)).toMatchObject({ok:false,message:'A firmware update is in progress.'});
  expect(r.board.xboot.pageWrites).toEqual([]);
});
