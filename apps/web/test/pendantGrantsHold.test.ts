import {expect,it,vi} from 'vitest';
import {pack,unpack} from '../../../packages/pendant-wire/src/packing.ts';
import {ArmGate} from '../src/machine-worker/pendant/armGate.ts';
import {TickBook} from '../src/machine-worker/pendant/ticks.ts';
import {holdGrant,holdSpeed,controlPhone} from '../src/machine-worker/pendant/holdGrant.ts';

const limits={jm:20,vm:1200,fr:1500};
const context={kind:2,features:5,axes:7,limits,percent:100,staging:true,
  admitted:true,locked:true,safe:true,direct:true,quality:true};
const stops={caps:7,capX:0,capY:0,capZ:0,stepMax:0,wheelSteps:0,holdMs:0,maxHold:0,armIdle:0};

it.each([[20,432],[50,496],[52,499],[53,500],[100,500]])('rounds down using the slowest jerk %i', (jm,speed)=>{
  expect(holdSpeed({...limits,jm},100)).toBe(speed);
  expect(holdSpeed({...limits,jm},80)).toBe(speed);
  expect(holdSpeed({...limits,jm},150)).toBe(Math.floor(speed/1.5));
});

it('narrows to the machine and feed ceilings and never fills a missing axis',()=>{
  expect(holdSpeed({...limits,fr:301.9},150)).toBe(201);
  expect(holdSpeed({...limits,vm:230.9},100)).toBe(230);
  expect(holdGrant({...context,axes:5})).toEqual({caps:23,capX:432000,capY:0,capZ:432000,
    maxHold:30,stepMax:10000,wheelSteps:0,armIdle:300,holdMs:250});
});

it.each([{staging:false},{features:1},{features:4},{direct:false},{locked:false},{safe:false},
  {quality:false},{admitted:false},{axes:0},{axes:8},{percent:NaN},{percent:0},{limits:{reason:17 as const}},
  {limits:{...limits,jm:0}},{limits:{...limits,vm:NaN}},{limits:{...limits,fr:Infinity}}])(
  'leaves only watch and stops when authority is missing %j',change=>{
    expect(holdGrant({...context,...change})).toEqual(stops);
  });

it('gives no grants at all to browser and unknown client kinds',()=>{
  for(const kind of [0,1,4]) expect(holdGrant({...context,kind})).toBeNull();
});

function fixture(){
  const state={staging:true,locked:true,safe:true,machine:7,epoch:1,motion:false,report:0};
  const release=vi.fn(),indicator=vi.fn(),result=vi.fn();
  const gate=new ArmGate({state:()=>state,release,indicator,result,raise:()=>{}});
  function phone(kind:number){
    const rows:Record<string,number>[]=[];
    const ticks=new TickBook({release:()=>{},end:vi.fn()});
    const input={...context,kind};
    const peer=controlPhone(gate,{session:'phone'+kind,ticks,read:()=>input,send:row=>rows.push(row)});
    peer.path(1,true,0);
    for(let i=0;i<20;i++){
      const tick=ticks.tick(1,i,50*i)!;
      ticks.echo(1,tick,50*i+35);
    }
    peer.refresh(1000);
    return {rows,ticks,peer,input};
  }
  return {phone,gate,release};
}

it('both native apps keep identical Grants 68 while one is armed and lose Hold when the path drops',()=>{
  const {phone,gate,release}=fixture();
  const a=phone(2);
  const row=a.rows.at(-1)!;
  const tick=a.ticks.tick(1,33,1010)!;
  const cmd={...tick,id:16,cmdId:1,machine:7,grantGen:row['gen']!};
  expect(a.peer.arm(cmd,1,1050)?.result).toBe(1);
  expect(gate.owner(1050)).toBe('phone2');
  const b=phone(3);
  expect(b.rows.at(-1)).toEqual(row);
  const wire={from:'pc',channel:'relay',features:5,axes:7} as const;
  expect(unpack(wire,pack(wire,[{...row,id:68}])!)).toEqual([row]);
  expect(row).toMatchObject({id:68,caps:23,capZ:432000});
  a.peer.path(2,false,1060);
  expect(gate.owner(1060)).toBeNull();
  expect(release).toHaveBeenCalledOnce();
  expect(a.rows.at(-1)).toMatchObject({...stops,gen:row['gen']!+1});
});

it('settings loss and an old challenge cannot silently re-arm after grant recovery',()=>{
  const {phone,gate}=fixture();
  const {peer,input,ticks,rows}=phone(3);
  const tick=ticks.tick(1,40,1010)!;
  const cmd={...tick,id:16,cmdId:1,machine:7,grantGen:rows.at(-1)!['gen']!};
  expect(peer.arm(cmd,1,1050)?.result).toBe(1);
  input.safe=false;
  peer.refresh(1060);
  expect(gate.owner(1060)).toBeNull();
  input.safe=true;
  peer.refresh(1070);
  expect(peer.arm({...cmd,cmdId:2,grantGen:rows.at(-1)!['gen']!},1,1080)?.result).toBe(3);
  expect(gate.owner(1080)).toBeNull();
});
it('a quiet pending phone cannot take control with stale quality and no last-moment refresh',()=>{
  const {phone,gate}=fixture();
  const a=phone(2),b=phone(3);
  for(const client of [a,b]){
    const tick=client.ticks.tick(1,45,1010)!;
    client.peer.arm({...tick,cmdId:1,machine:7,grantGen:client.rows.at(-1)!['gen']!},1,1050);
  }
  b.peer.frame(2000);
  gate.report({seq:2,vel:0,qr:32},2500);
  expect(gate.owner(2500)).toBeNull();
});

it('a repeated successful Arm cannot invalidate the fresh challenge issued after arming',()=>{
  const {phone}=fixture();
  const {peer,ticks,rows}=phone(2);
  const tick=ticks.tick(1,40,1010)!;
  const cmd={...tick,cmdId:1,machine:7,grantGen:rows.at(-1)!['gen']!};
  peer.arm(cmd,1,1050);
  const after=ticks.tick(1,42,1100)!;
  peer.arm(cmd,1,1110);
  expect(ticks.echo(1,after,1120)?.current).toBe(true);
});

it('rechecks the speed ceiling at the gate before a changed override is published',()=>{
  const {phone,gate,release}=fixture();
  const {peer,ticks,input,rows}=phone(2);
  const tick=ticks.tick(1,40,1010)!;
  const grant=rows.at(-1)!;
  expect(peer.arm({...tick,cmdId:1,machine:7,grantGen:grant['gen']!},1,1050)?.result).toBe(1);
  input.percent=150;
  gate.check(1060);
  expect(rows.at(-1)).toBe(grant);
  expect(gate.owner(1060)).toBeNull();
  expect(release).toHaveBeenCalledOnce();
});

it('requires the path to be up even if the source and echo quality still say direct',()=>{
  const {phone}=fixture();
  const {peer,ticks,rows}=phone(3);
  expect(rows.at(-1)?.['caps']).toBe(23);
  vi.spyOn(ticks,'quality').mockReturnValue({hold:true,wheel:true,command:true});
  peer.path(1,false,1010);
  expect(rows.at(-1)).toMatchObject(stops);
});
