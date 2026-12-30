import { vi } from 'vitest';
import type { Bytes } from '../../src/cloud/pendantV2/crypto.ts';
import { hostRooms } from '../../src/cloud/pendantV2/host.ts';
import { readSession } from '../../src/cloud/account.ts';

// Use with workers/run/test/pendant-local.jsonc. No real account or cookie.
export async function localRelay(hash:Bytes) {
  const live = new AbortController();
  const queue:Bytes[] = [];
  let wake:(()=>void)|undefined;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    live.abort();
    wake?.();
    vi.unstubAllGlobals();
  }
  vi.stubGlobal('location',{origin:'http://127.0.0.1:39727'});
  vi.stubGlobal('fetch',async (path:string) => {
    if (path !== '/api/session') throw new Error('unexpected request');
    return Response.json({pendantV2:true,account:{subject:'local',canConnect:true}});
  });
  let send:(bytes:Bytes)=>boolean = ()=>false;
  let handshake!:<T>(accept:()=>Promise<T>)=>Promise<T>;
  let dispatchRelay!:<T extends {id:number}>(row:T,session:(r:T)=>void,control:(r:T)=>void)=>boolean;
  let accepts:(path:'relay',id:number)=>boolean=()=>false;
  let grants:unknown;
  try {
    const grant = (await readSession()).signedIn;
    if (!grant?.pendantV2) throw new Error('missing local grant');
    // Node simulates one LIVE tab. No other tab competes for its lock.
    const locks = {request:(_name:string,_options:LockOptions,run:()=>Promise<void>)=>run()} as unknown as LockManager;
    await new Promise<void>((resolve,reject)=>{
      void hostRooms(grant,live.signal,locks,host=>{
        const room = host.add('test',{
          // The local board fixture has no armed state, only Watch, Pause and StopJob.
          disarm:vi.fn(), grants:row=>{grants=row;},
          notice(value) { if (value !== 'peer-joined') close(); },
          frame(data) {
            if (queue.length >= 16) return close();
            queue.push(data);
            wake?.();
          },
          ended:close, signedOut:close,
        });
        if (!room) throw new Error('missing test room');
        send = room.send;
        handshake=room.handshake;
        dispatchRelay=room.dispatchRelay;
        accepts=room.accepts;
        room.setGrants({caps:7,capX:0,capY:0,capZ:0,stepMax:0,wheelSteps:0,holdMs:0,maxHold:0,armIdle:0});
        void room.start(hash).then(resolve,reject);
      }).then(()=>reject(new Error('host ended')),reject);
    });
  }
  catch (error) { close(); throw error; }
  async function next(timeoutMs=10000) {
    if (!closed && !queue.length) await new Promise<void>((resolve,reject)=>{
      const timer = setTimeout(()=>reject(new Error('relay timeout')),timeoutMs);
      wake = () => { clearTimeout(timer); resolve(); };
    });
    const data = queue.shift();
    if (!data) throw new Error('relay closed');
    return data;
  }
  return {next, close, accepts, handshake, dispatchRelay, get grants(){return grants;}, write(data:Bytes) {
    if (!send(data)) throw new Error('relay send failed');
  }};
}
