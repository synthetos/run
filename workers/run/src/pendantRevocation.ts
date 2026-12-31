import type { AccountsBinding } from './authConfig.ts';
import { withinSecond } from './pendantDeadline.ts';
import { type RoomSocket, type RoomSockets, type RoomState, trySend } from './pendantSockets.ts';

const MINUTE=60000;
const RECORD='v2-sign-out';
type Refusals={repeat:boolean; entries:{sid:string;at:number}[]};
type Phone={sid:string;next:number;signedOut?:boolean;pending?:boolean;attempt?:number};
type Context={state:RoomState;sockets:RoomSockets;accounts:AccountsBinding|undefined;deps:{now():number}};

export class Revocation {
  readonly #r:Context;
  constructor(resources:Context) { this.#r=resources; }

  #phone() {
    const ws=this.#r.sockets.live('phone')[0];
    const data=ws?.deserializeAttachment() as Phone|undefined;
    return ws && data?.sid ? {ws,data} : null;
  }

  signedOut() { return this.#phone()?.data.signedOut === true; }

  async #record() {
    return await this.#r.state.storage.get(RECORD) as Refusals|undefined;
  }

  async refused(sid:string) {
    return (await this.#record())?.entries.some(entry=>entry.sid===sid);
  }

  async repeat() { return (await this.#record())?.repeat; }

  async joined() {
    const record=await this.#record();
    if (record?.repeat) await this.#r.state.storage.put(RECORD,{...record,repeat:false});
  }

  async forget() { await this.#r.state.storage.delete(RECORD); }

  async #status(sid:string) {
    const {accounts}=this.#r;
    try {
      if (!accounts?.pendantSessionActive) return;
      return await withinSecond(accounts.pendantSessionActive(sid));
    } catch {
      return;
    }
  }

  #matches(ws:RoomSocket,sid:string,pc:RoomSocket) {
    const live=this.#phone();
    return this.#r.sockets.pc()?.ws===pc && live?.ws===ws && live.data.sid===sid && !live.data.signedOut;
  }

  async schedule(end:number,now:number,stillOwner:()=>Promise<boolean>) {
    const {state,sockets}=this.#r;
    const phone=this.#phone();
    if (!phone || phone.data.signedOut) return state.storage.setAlarm(end);
    const {ws,data}=phone;
    const next=data.next ?? now;
    if (now<next) return state.storage.setAlarm(Math.min(end,next));
    const pc=sockets.pc()?.ws;
    const attempt=data.attempt ?? 0;
    const delay=data.pending ? ([1000,2000][attempt] ?? 10000) : MINUTE;
    const upcoming={...data,next:now+delay,attempt:Math.min(2,attempt+1)};
    ws.serializeAttachment(upcoming);
    await state.storage.setAlarm(Math.min(end,upcoming.next));
    if (!pc) return;
    await this.#answer({pc,ws,data:upcoming},end,stillOwner);
  }

  async #answer(link:{pc:RoomSocket;ws:RoomSocket;data:Phone},end:number,stillOwner:()=>Promise<boolean>){
    const {pc,ws,data}=link;
    const {state}=this.#r;
    const status=await this.#status(data.sid);
    if (status!=='active' && status!=='revoked') return;
    const prior=status==='revoked'?await this.#record():undefined;
    if (!await stillOwner() || !this.#matches(ws,data.sid,pc)) return;
    const answered=this.#r.deps.now();
    if (answered>=end) return;
    if(status==='active'){
      if(!data.pending) return;
      const checked={...data,pending:false,next:answered+MINUTE};
      ws.serializeAttachment(checked);
      trySend(pc,'peer-joined');
      await state.storage.setAlarm(Math.min(end,checked.next));
      return;
    }
    // No access token for an earlier revoked session can still be valid after six minutes.
    const entries=(prior?.entries ?? []).filter(entry=>entry.at>answered-6*MINUTE);
    entries.push({sid:data.sid,at:answered});
    ws.serializeAttachment({...data,signedOut:true});
    trySend(pc,'peer-signed-out');
    await Promise.all([state.storage.put(RECORD,{entries,repeat:true}),state.storage.setAlarm(end)]);
  }
}
