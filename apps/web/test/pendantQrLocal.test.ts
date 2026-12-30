import { it, expect } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { generate } from '../src/cloud/pendantV2/crypto.ts';
import { PairBook } from '../src/cloud/pendantV2/pairBook.ts';
import type { Snapshot } from '../src/cloud/pendantV2/pairStore.ts';
import { pairAndroid } from '../src/pendant-worker/pairAndroid.ts';
import { localRelay } from './loopback/relay.ts';
import { channel } from './loopback/pc.ts';
import { firstReport } from './qr/firstReport.ts';
import { pendantAxes, pendantPosition } from '../src/pendant/axes.ts';
import { watchOnce } from './qr/watch.ts';
import { watchRoom,confirmWatch } from '../src/cloud/pendantV2/watchSession.ts';
import { board } from './loopback/board.ts';
import fixtures from '../../../packages/pendant-wire/test/fixtures/pendant-v2.json' with {type:'json'};

function deferred<T>() {
  let resolve!:(value:T)=>void;
  const promise=new Promise<T>(done=>{resolve=done;});
  return {resolve,promise};
}
it('reports only standard linear modes from a complete board read',()=>{
  const settings={xam:1,yam:2,zam:1,aam:1,bam:1,cam:1};
  expect(pendantAxes({settings,reading:false})).toBe(5);
  expect(pendantAxes({settings,reading:true})).toBe(0);
  expect(pendantAxes({settings:{yam:1,zam:0},reading:false})).toBe(2);
  expect(pendantAxes(null)).toBe(0);
  const sample={valid:3,x:100,y:200,z:300};
  expect(pendantPosition(5,sample)).toEqual({x:100,y:0,z:300});
  expect(pendantPosition(2,sample)).toEqual({x:0,y:200,z:0});
  expect(pendantPosition(7,{...sample,valid:2})).toEqual({x:0,y:0,z:0});
});
it('gets a running report from the browser trial simulator',async()=>{
  const {info,status}=await firstReport(42);
  expect(info).toMatchObject({id:71,machine:7,axes:7,lagMs:2400,staleMs:3000});
  expect(status).toMatchObject({id:65,machine:7,state:3,probe:42});
  expect(status.progress).toBeGreaterThan(0);
});
// Transfer only the QR modules and the user's screen comparison in this test.
// Both encrypted handshakes run through the local Worker.
it.skipIf(process.env.PENDANT_QR_SIM!=='1')('pairs from QR pixels, reloads both records and watches the board',async()=>{
  let saved:Snapshot|null=null;
  const book=new PairBook({
    async read(){return structuredClone(saved);},
    async commit(_,next){
      if(next.revision!==(saved?.revision ?? 0)+1) throw new Error('stale');
      saved=structuredClone(next);
    },
  },'pc',()=> 'local');
  await book.create(await generate());
  const scan=deferred<boolean[][]>();
  const shown=deferred<string>();
  const server=createServer(async(req,res)=>{
    if(req.headers.origin || req.headers.host!=='127.0.0.1:39728') return void res.writeHead(403).end();
    res.setHeader('cache-control','no-store');
    if(req.url==='/qr') res.end(JSON.stringify(await scan.promise));
    else if(req.url==='/compare') res.end(await shown.promise);
    else res.writeHead(404).end();
  });
  server.listen(39728,'127.0.0.1');
  await once(server,'listening');
  try {
    const peer=await pairAndroid(book,{
      origin:'http://127.0.0.1:39727',pcName:'Mac',name:'sim',
      signal:AbortSignal.timeout(90000),
      show:matrix=>{if(matrix) scan.resolve(matrix);},
      compare:async code=>{shown.resolve(code);return true;},
    });
    expect(peer.state).toBe('confirmed');
    if(process.env.PENDANT_QR_PAGE==='1') return await watchOnce(book,peer.id);
    const record=(await book.load(Date.now()))!;
    const offer=await watchRoom(record.local,record.peers[0]!);
    const relay=await localRelay(offer.hash);
    try {
      const accepted=await offer.accept(await relay.next());
      relay.write(accepted.response);
      const c=await channel(relay,accepted.keys);
      const probe=await confirmWatch(1,await c.read(35),async n=>{await book.saveCounter(peer.id,n,Date.now());},c.send);
      const sample=(id:number)=>fixtures.valid.find(v=>v.value.id===id)!.value;
      const fake=await board(7,Buffer.from(accepted.nonce).toString('hex'));
      await c.send({...sample(71),seq:1,machine:7,lagMs:2400,staleMs:3000,
        limitsKnown:0,minX:0,minY:0,minZ:0,maxX:0,maxY:0,maxZ:0,name:'TinyG',length:5},
        {...sample(65),...await fake.advance(),seq:1,machine:7,probe,links:2});
      expect((await c.read(1)).probe).toBe(43);
      expect((await book.load(Date.now()))!.peers[0]?.n).toBe(2);
    } finally {relay.close();}
  } finally {server.closeAllConnections();server.close();}
},100000);
