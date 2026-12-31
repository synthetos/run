import {expect,it,vi} from 'vitest';
import {pack,unpack} from '../../../packages/pendant-wire/src/packing.ts';
import {ArmGate} from '../src/machine-worker/pendant/armGate.ts';
import {ClockGuard} from '../src/machine-worker/pendant/clockGuard.ts';
import {TickBook} from '../src/machine-worker/pendant/ticks.ts';
import {holdGrant,holdSpeed,controlPhone} from '../src/machine-worker/pendant/holdGrant.ts';

const limits={jm:20,vm:1200,fr:1500};
const context={kind:2,features:5,axes:7,limits,percent:100,staging:true,
  firmware:true,admitted:true,locked:true,safe:true,direct:true,quality:true};
const stops={caps:7,capX:0,capY:0,capZ:0,stepMax:0,wheelSteps:0,holdMs:0,maxHold:0,armIdle:0};

it.each([[20,432],[50,496],[52,499],[53,500],[100,500]])('rounds down using the slowest jerk %i', (jm,speed)=>{
  expect(holdSpeed({...limits,jm},100)).toBe(speed);
  expect(holdSpeed({...limits,jm},80)).toBe(speed);
  expect(holdSpeed({...limits,jm},150)).toBe(speed);
});

it('narrows to the machine and feed ceilings and never fills a missing axis',()=>{
  expect(holdSpeed({...limits,fr:301.9},150)).toBe(301);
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
    const retire=vi.fn();
    const ticks=new TickBook({release:retire,end:vi.fn()});
    const input={...context,kind};
    const peer=controlPhone(gate,{session:'phone'+kind,ticks,read:()=>input,send:row=>rows.push(row)});
    peer.path(1,true,0);
    for(let i=0;i<20;i++){
      const tick=ticks.tick(1,i,50*i)!;
      ticks.echo(1,tick,50*i+35);
    }
    peer.refresh(1000);
    return {rows,ticks,peer,input,retire};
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

it('retains the owner across a feed override and invalidates the old tick on publication',()=>{
  const {phone,gate,release}=fixture();
  const {peer,ticks,input,rows}=phone(2);
  const tick=ticks.tick(1,40,1010)!;
  const grant=rows.at(-1)!;
  expect(peer.arm({...tick,cmdId:1,machine:7,grantGen:grant['gen']!},1,1050)?.result).toBe(1);
  const before=ticks.tick(1,41,1060)!;
  input.percent=150;
  expect(gate.owner(1070)).toBe('phone2');
  expect(rows.at(-1)).toBe(grant);
  peer.refresh(1080);
  expect(rows.at(-1)!['gen']).toBe(grant['gen']!+1);
  expect(ticks.echo(1,before,1090)?.current).toBe(false);
  expect(gate.owner(1090)).toBe('phone2');
  expect(release).not.toHaveBeenCalled();
});

it('requires the path to be up even if the source and echo quality still say direct',()=>{
  const {phone}=fixture();
  const {peer,ticks,rows}=phone(3);
  expect(rows.at(-1)?.['caps']).toBe(23);
  vi.spyOn(ticks,'quality').mockReturnValue({hold:true,wheel:true,command:true});
  peer.path(1,false,1010);
  expect(rows.at(-1)).toMatchObject(stops);
});

function armed(){
  const {gate,phone,release}=fixture();
  const client=phone(2);
  const {ticks,peer,rows,retire}=client;
  const first=ticks.tick(1,40,1010)!;
  expect(peer.arm({...first,cmdId:1,machine:7,grantGen:rows.at(-1)!['gen']!},1,1050)?.result).toBe(1);
  retire.mockClear();
  const old=ticks.tick(1,41,1060)!;
  ticks.tick(1,42,1110);
  expect(gate.owner(1220)).toBe('phone2');
  return {...client,gate,release,old};
}

it('retires the gesture on loss, preserves ownership through narrower grants and requires fresh proof',()=>{
  const {peer,rows,ticks,old,retire,release,gate}=armed();
  expect(retire).toHaveBeenCalledOnce();
  expect(ticks.echo(1,old,1230)?.current).toBe(false);
  peer.refresh(1230);
  expect(rows.at(-1)).toMatchObject(stops);
  expect(gate.owner(1230)).toBe('phone2');
  let recovered=0;
  for(let i=0;i<90;i++){
    const now=1250+i*50;
    const tick=ticks.tick(1,i,now)!;
    ticks.echo(1,tick,now+30);
    peer.frame(now+30);
    peer.refresh(now+30);
    if(rows.at(-1)!['caps']===23){
      recovered=now+30;
      expect(ticks.echo(1,tick,recovered)?.current).toBe(false);
      break;
    }
  }
  expect(recovered).toBeGreaterThanOrEqual(5000);
  expect(gate.owner(recovered)).toBe('phone2');
  expect(release).not.toHaveBeenCalled();
  const next=ticks.tick(1,140,recovered+50)!;
  expect(ticks.echo(1,next,recovered+80)?.current).toBe(true);
});

it.each(['clock','invalid override','silence','path','lock'] as const)('a quality breach never masks %s loss',event=>{
  const {peer,ticks,input,gate}=armed();
  peer.refresh(1220);
  if(event==='clock') expect(new ClockGuard(()=>ticks.clear()).check(1230,1230,1179)).toBe(false);
  if(event==='invalid override') input.percent=0;
  if(event==='path') peer.path(2,false,1230);
  if(event==='lock') input.locked=false;
  expect(gate.owner(event==='silence'?3050:1230)).toBeNull();
});

it('refuses a fresh slide during the breach even from the retained owner',()=>{
  const {peer,ticks,rows,gate}=armed();
  peer.refresh(1220);
  const tick=ticks.tick(1,50,1250)!;
  expect(peer.arm({...tick,cmdId:2,machine:7,grantGen:rows.at(-1)!['gen']!},1,1280)?.result).toBe(2);
  expect(gate.owner(1280)).toBe('phone2');
});
