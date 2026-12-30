import {expect,it} from 'vitest';
import {JobProjection,JobDelivery} from '../src/jobInfo.ts';
import {Scheduler} from '../src/scheduler.ts';

it('projects only active jobs and repeats on the two second boundary',()=>{
  const projection=new JobProjection();
  const delivery=new JobDelivery();
  const status={machine:0,valid:8,jobRun:3};
  const get=(file:string)=>projection.update(status,file);
  expect(delivery.take(null,0)).toBeNull();
  const first=get('a/b\\p\u202eart.nc');
  expect(first).toMatchObject({id:72,seq:1,machine:0,jobRun:3,name:'part.nc',length:7,flags:0});
  expect(delivery.take(first,10)).toEqual({record:first,repeat:false});
  expect(delivery.take(get('part.nc'),2009)).toBeNull();
  expect(delivery.take(first,2010)).toEqual({record:first,repeat:true});
  expect(new JobDelivery().take(first,2011)?.repeat).toBe(false);
  const renamed=get('x'.repeat(97)+'.nc');
  expect(renamed).toMatchObject({seq:2,length:64,flags:1});
  expect(delivery.take(renamed,2012)?.repeat).toBe(false);
  expect(projection.update({...status,machine:4},'test')).toMatchObject({seq:3});
  expect(projection.update({...status,jobRun:4},'test')).toMatchObject({seq:4});
  expect(projection.update({...status,valid:0},'test')).toBeNull();
  expect(projection.update({...status,jobRun:0},'test')).toBeNull();
  expect(delivery.take(null,5000)).toBeNull();
});

it('schedules reliable names after MachineInfo, repeats on rt, discards queued obsolete names',()=>{
  const s=new Scheduler('pc',['direct']);
  const row={id:72,seq:1,machine:2,jobRun:3,name:'a',length:1,flags:0};
  s.offer('direct',{id:71,machine:2},0);
  s.offer('direct',row,0);
  expect(s.take('direct',0)?.records[0]?.id).toBe(71);
  expect(s.take('direct',0)).toEqual({channel:'cmd',records:[row]});
  s.offer('direct',row,2000,true);
  expect(s.take('direct',2000)).toEqual({channel:'rt',records:[row]});
  s.offer('direct',row,4000);
  s.offer('direct',{id:65,machine:2,valid:0,jobRun:0},4001);
  expect(s.take('direct',4001)?.records.map(r=>r.id)).toEqual([65]);
});
