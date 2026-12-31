import {createServer} from 'node:http';
import {once} from 'node:events';
import {expect,it,vi} from 'vitest';
import {hostRooms} from '../src/cloud/pendantV2/host.ts';
import {generate} from '../src/cloud/pendantV2/crypto.ts';
import {PairBook} from '../src/cloud/pendantV2/pairBook.ts';
import type {Snapshot} from '../src/cloud/pendantV2/pairStore.ts';
import {pairAndroid} from '../src/pendant-worker/pairAndroid.ts';
import {watchHost} from '../src/pendant-worker/watchHost.ts';
import {firstReport} from './qr/firstReport.ts';
import {Handshakes} from '../src/cloud/pendantV2/handshakes.ts';

const local='http://127.0.0.1:39727';
function deferred<T>(){
  let resolve!:(value:T)=>void;
  const promise=new Promise<T>(done=>{resolve=done;});
  return {resolve,promise};
}

// Preserve only the structured-clone snapshot between independent host instances.
function storage(){
  let saved:Snapshot|null=null;
  return ()=>new PairBook({
    async read(){return structuredClone(saved);},
    async commit(_,next){
      if(next.revision!==(saved?.revision??0)+1) throw new Error('stale');
      saved=structuredClone(next);
    },
  },'pc',()=> 'local');
}

async function boot(book:PairBook,onReport:(at:number)=>void){
  const controller=new AbortController();
  const locks={request:(_:string,_o:unknown,run:()=>Promise<void>)=>run()} as unknown as LockManager;
  let owner!:Parameters<Parameters<typeof hostRooms>[3]>[0];
  const held=hostRooms({subject:'local',pendantV2:true},controller.signal,locks,h=>{owner=h;});
  vi.spyOn(owner,'pairings','get').mockReturnValue(book);
  let busy=false;
  const host=watchHost(owner,mark=>{
    if(busy) return;
    busy=true;
    void firstReport(0).then(sample=>{
      onReport(Date.now());
      host.publish(sample,mark);
    }).finally(()=>{busy=false;});
  });
  await host.restore(await book.load(Date.now()));
  return {remove:host.remove,async close(){host.close();controller.abort();await held;}};
}

const runs=Number(process.env.PENDANT_TRIAL_RUNS??1);
for(let run=1;run<=runs;run++) it.skipIf(process.env.PENDANT_WATCH_LOCAL!=='1')('watch restart '+run,async()=>{
  const account={subject:'local',canConnect:true};
  vi.stubGlobal('location',{origin:local});
  vi.stubGlobal('fetch',async(path:string)=>{
    if(path!=='/api/session') throw new Error('Unexpected path');
    return Response.json({account,pendantV2:true});
  });
  const open=storage();
  const book=open();
  const trace:string[]=[];
  const original=Handshakes.prototype.run;
  const attempt=vi.spyOn(Handshakes.prototype,'run').mockImplementation(async function(this:Handshakes,fn,wait){
    const n=(await book.load(Date.now()))?.peers[0]?.n;
    trace.push(Date.now()+' pc handshake '+n);
    try{return await original.call(this,()=>{trace.push(Date.now()+' pc start '+n);return fn();},wait);}
    catch(error){
      trace.push(Date.now()+' pc rejected '+n+' '+(error instanceof Error && error.message==='Handshake unavailable'?'budget':'ended'));
      throw error;
    }
  });
  await book.create(await generate());
  const qr=deferred<boolean[][]>(),compare=deferred<string>(),done=deferred<void>();
  let sent=0,id='';
  let pc:Awaited<ReturnType<typeof boot>>|undefined;
  const start=async()=>{pc=await boot(open(),at=>{sent=at;});};
  const server=createServer(async(req,res)=>{
    if(req.headers.origin || req.headers.host!=='127.0.0.1:39728') return void res.writeHead(403).end();
    res.setHeader('cache-control','no-store');
    if(req.url==='/qr') return res.end(JSON.stringify(await qr.promise));
    if(req.url==='/compare') return res.end(await compare.promise);
    if(req.url==='/sent') return res.end(String(sent));
    if(req.url==='/trace') return res.end(trace.join(' '));
    if(req.url==='/close') await pc!.close();
    else if(req.url==='/restart') await start();
    else if(req.url==='/remove') await pc!.remove(id);
    else if(req.url==='/done') done.resolve();
    else return res.writeHead(404).end();
    return res.end('ok');
  });
  server.listen(39728,'127.0.0.1');
  await once(server,'listening');
  try{
    const peer=await pairAndroid(book,{
      origin:local,pcName:'Local',signal:AbortSignal.timeout(120000),
      show:matrix=>{if(matrix) qr.resolve(matrix);},
      compare:async code=>{compare.resolve(code);return true;},
    });
    id=peer.id;
    await start();
    await done.promise;
    expect((await book.load(Date.now()))?.peers.length).toBe(0);
  }finally{
    attempt.mockRestore();
    await pc?.close();
    server.close();
    vi.unstubAllGlobals();
  }
},180000);
