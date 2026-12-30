import type { AccountsBinding } from './authConfig.ts';
import { withinSecond } from './pendantDeadline.ts';
import { type RoomSocket, type RoomSockets, type RoomState, trySend } from './pendantSockets.ts';

const MINUTE=60000;
const RECORD='v2-sign-out';
type Refusals={repeat:boolean; entries:{sid:string;at:number}[]};
type Phone={sid:string;next:number;signedOut?:boolean};
type Context={state:RoomState;sockets:RoomSockets;accounts:AccountsBinding|undefined};
export const SIGNED_OUT=4011;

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

  async #revoked(sid:string) {
    const {accounts}=this.#r;
    try {
      if (!accounts?.pendantSessionActive) return false;
      return await withinSecond(accounts.pendantSessionActive(sid))==='revoked';
    } catch {
      return false;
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
    const upcoming={...data,next:now+MINUTE};
    ws.serializeAttachment(upcoming);
    await state.storage.setAlarm(Math.min(end,upcoming.next));
    if (!pc || !await this.#revoked(data.sid)) return;
    const prior=await this.#record();
    if (!await stillOwner() || !this.#matches(ws,data.sid,pc)) return;
    // No access token for an earlier revoked session can still be valid after six minutes.
    const entries=(prior?.entries ?? []).filter(entry=>entry.at>now-6*MINUTE);
    entries.push({sid:data.sid,at:now});
    ws.serializeAttachment({...upcoming,signedOut:true});
    trySend(pc,'peer-signed-out');
    await Promise.all([state.storage.put(RECORD,{entries,repeat:true}),state.storage.setAlarm(end)]);
  }
}
