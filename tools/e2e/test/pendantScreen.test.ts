import { expect,it } from 'vitest';
import { LAG_AMBER_MS, LAG_RED_MS } from '../../../packages/machine/src/dro.ts';
import { openBoard } from './pendantRealtime.ts';
import { connect } from '../../../apps/web/test/loopback/pc.ts';
import { localRelay } from '../../../apps/web/test/loopback/relay.ts';
import { digest } from '../../../apps/web/src/cloud/pendantV2/crypto.ts';
import { StopHistory } from '../../../apps/web/src/machine-worker/stopHistory.ts';
import { JobDelivery, JobProjection } from '../../../packages/pendant-wire/src/jobInfo.ts';
import { checkState } from '../../../packages/pendant-wire/src/index.ts';
import rows from '../../../packages/pendant-wire/test/fixtures/pendant-v2.json' with {type:'json'};

type First=Awaited<ReturnType<typeof connect>>;
type Pc=Awaited<ReturnType<First['reconnect']>>;
const long=process.env.PENDANT_LONG==='1';
const last=long?4:3;
type Board=Awaited<ReturnType<typeof openBoard>>;
type Row=Awaited<ReturnType<Pc['read']>>;
const sample=(id:number)=>rows.valid.find(v=>v.value.id===id)!.value;

function stops(pc:Pc,board:Board,machine:number){
  const history=new StopHistory();
  let count=0;
  let pending=0;
  async function request(row:Row){
    const opId=++count;
    const end=opId===last;
    expect(pending).toBe(0);
    expect(row).toMatchObject({id:4,opId,machine,action:end?4:1});
    const target=board.snapshot().jobRun;
    expect(target).toBeGreaterThan(0);
    const fallback=checkState(row,null,target)==='asPause';
    const id='p.'+pc.nonce+'.'+opId;
    const reply=history.begin({v:1,kind:'stop-request',id,action:end&&!fallback?'stopJob':'pause'},
      String(machine),ack=>expect(ack.accepted).toBe(true));
    if(!reply) throw new Error('Expected new request');
    const written=board.write(end&&!fallback);
    await pc.send({id:66,opId,phase:1,applied:0});
    const result=await written;
    reply(result);
    await pc.send({id:66,opId,phase:result===true?2:result==='not-needed'?5:4,applied:fallback?2:1});
    expect(fallback).toBe(false);
    pending=opId;
  }
  async function observe(){
    if(!pending) return;
    if(pending===last ? !board.ended() : !board.held()) return;
    await pc.send({id:66,opId:pending,phase:3,applied:1});
    pending=0;
  }
  return {request,observe,done:()=>count===last && !pending,paused:()=>count===1 && !pending};
}

async function serve(pc:Pc,board:Board,projection:JobProjection,initial=true){
  const names=new JobDelivery();
  const hash=await digest(new TextEncoder().encode('synthetos-machine:loopback'));
  const machine=new DataView(hash.buffer).getUint32(0,true);
  const gate=stops(pc,board,machine);
  const progress=new Set<number>();
  let seq=0;
  let resumeAt=0;
  let resumed=0;
  let keeps=0;
  let failure:unknown;
  const watch=board.watch(async s=>{
    await gate.observe();
    if(long && s.state===3 && (s.posAge>=400 || (resumed && performance.now()-resumed<800))){
      console.log('Running probe, marker ms, velocity, line, ms from PC Resume',
        s.probe,s.posAge,board.velocity(),board.executing(),resumed?Math.round(performance.now()-resumed):null);
    }
    if(s.state===3) progress.add(s.progress);
    seq++;
    const info={...sample(71),seq,machine,name:'TinyG',length:5,limitsKnown:0,
      minX:0,minY:0,minZ:0,maxX:0,maxY:0,maxZ:0,lagMs:LAG_AMBER_MS,staleMs:LAG_RED_MS};
    const status={...sample(65),seq,machine,links:2,...s};
    const job=names.take(projection.update(status,board.file()),performance.now());
    await pc.send(info,...(job?[job.record]:[]),status);
    if(seq===1){
      await pc.send({...sample(68),caps:7});
      if(initial) await board.start(long,fixtureName());
    }
    if(long && gate.paused()){
      if(!resumeAt) resumeAt=performance.now()+3500;
      if(performance.now()>resumeAt){
        board.resume();
        resumed=performance.now();
        resumeAt=Infinity;
      }
    }
  },error=>{failure=error;pc.close();});
  if(typeof pc.probe!=='number') throw new Error('Missing Hello probe');
  watch.probe(pc.probe);
  try{
    for(;;){
      const row=await pc.read();
      if(row.id===36) break;
      if(row.id===4){
        const release=watch.stopPending();
        try{await gate.request(row);watch.changed();}finally{release();}
        continue;
      }
      expect(row.id).toBe(1);
      if(row.probe===60000 && gate.done()){watch.close();continue;}
      keeps++;
      if(typeof row.probe!=='number') throw new Error('Missing Keep probe');
      watch.probe(row.probe);
    }
  }catch(error){
    if(failure) throw failure;
    if(!long || !initial || !(error instanceof Error) || error.message!=='Dart closed') throw error;
    expect(board.snapshot().state).toBe(3);
    return;
  }finally{watch.close();}
  console.log('Watch Status / Keeps',seq,keeps);
  expect(progress.size).toBeGreaterThan(2);
  expect(gate.done()).toBe(true);
  expect(board.ended()).toBe(true);
  expect(board.writes()).toMatch(/N\d+ G1/);
  console.log('Status samples',seq,'distinct running progress values',progress.size);
}
function fixtureName(){
  switch(process.env.PENDANT_CASE){
    case 'accent': return 'é'.repeat(97)+'.nc';
    case 'bad': return 'p\u202eart.nc';
    default: return 'part.nc';
  }
}

const key=process.env.PENDANT_TEST_KEY;
it.skipIf(!key || !process.env.PENDANT_SCREEN)('Pixel controls the real-time fake serial job',async()=>{
  const pc=await connect(key!);
  try{
    const board=await openBoard();
    try{
      expect(board.firmware).toBe(450.07);
      const projection=new JobProjection();
      await serve(pc,board,projection);
      if(long){
        const before=board.snapshot();
        const line=board.executing();
        const start=performance.now();
        const second=await pc.reconnect(process.env.PENDANT_RELAY==='1' ? localRelay : undefined);
        try{
          const after=board.snapshot();
          const gap=performance.now()-start;
          console.log('Reconnect ms, progress before/after',gap,before.progress,after.progress);
          expect(gap).toBeGreaterThan(4000);
          expect(after.jobRun).toBe(before.jobRun);
          console.log('Executing line before/after',line,board.executing());
          expect(board.executing()).toBeGreaterThan(line);
          expect(after.progress).toBeGreaterThanOrEqual(before.progress);
          expect(after.state).toBe(3);
          await serve(second,board,projection,false);
        } finally {second.close();}
      }
    } finally {await board.close();}
  }finally{pc.close();}
},long?300000:50000);
