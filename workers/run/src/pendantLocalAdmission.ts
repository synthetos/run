import { accountCall } from './pendantLedger.ts';
import { CLOSE, sameHash } from './pendantProtocol.ts';
import { LOCAL_PROTOCOL } from './pendantProtocolV2.ts';
import type { RoomDeps } from './pendantRoom.ts';
import type { PendantNamespace } from './pendantRoute.ts';
import { trySend, type Candidate, type LocalOwner, type Pc, type RoomSocket, type RoomSockets, type RoomState } from './pendantSockets.ts';

type Resources = { state:RoomState; sockets:RoomSockets; deps:RoomDeps; rooms:PendantNamespace };
const denied = () => new Response(null,{status:403});
const absent = (pair:boolean) => pair ? denied() : new Response(null,{status:404});

function forbidden(request:Request) {
  return request.headers.has('x-account') || request.headers.has('x-phone');
}

// This admission state lives on the computer socket across hibernation. The
// public route already checked the proof against the namespaced room address.
export class LocalAdmission {
  readonly #r:Resources;
  constructor(resources:Resources) { this.#r=resources; }

  async claim(request:Request, pair:boolean, hash:string) {
    if(forbidden(request)) return denied();
    const room=request.headers.get('x-room');
    const {sockets,deps}=this.#r;
    const pc=sockets.pc();
    const owner=pc?.attachment.local;
    const now=deps.now();
    // Absence costs no phone opening. A pairing offer still fails closed.
    if(!pc || now>=pc.attachment.expiresAt) return absent(pair);
    if(!owner || owner.room!==room || owner.pair!==pair || !sameHash(hash,pc.attachment.joinHash)) return denied();
    if(pair && pc.attachment.joins) return this.#secondScan(pc,owner,now);
    if(pc.attachment.joins || owner.candidate || sockets.live('phone').length) return denied();
    return this.#open(pc,owner);
  }

  #secondScan(pc:Pc,owner:LocalOwner,now:number) {
    if(!owner.saving && now<pc.attachment.pairedUntil!) {
      trySend(pc.ws,'scanned-twice');
      this.#r.sockets.closeAll(CLOSE.peerLeft,'scanned twice');
    }
    return denied();
  }

  async #open(pc:Pc,owner:LocalOwner) {
    const {state,deps}=this.#r;
    const now=deps.now();
    const pair=owner.pair;
    const deadline=Math.min(pc.attachment.expiresAt,now+(pair?60000:10000));
    const candidate={id:crypto.randomUUID(),deadline,step:0};
    const {server,response}=deps.upgrade(LOCAL_PROTOCOL);
    // No await before registration. A concurrent scan must see the first claim.
    state.acceptWebSocket(server,['phone','v2']);
    server.serializeAttachment({role:'phone',openedAt:now});
    pc.ws.serializeAttachment(pair ? {...pc.attachment,joins:1,pairedUntil:deadline}
      : {...pc.attachment,local:{...owner,candidate}});
    const alarm=state.storage.setAlarm(deadline);
    trySend(pc.ws,pair?'peer-joined':'candidate:'+candidate.id);
    trySend(server,'joined');
    await alarm;
    return response;
  }

  // An unconfirmed viewer never owns the computer's room.
  leave(ws:RoomSocket) {
    const {sockets}=this.#r;
    const pc=sockets.pc();
    const owner=pc?.attachment.local;
    if(!pc || !owner?.candidate || sockets.roleOf(ws)!=='phone') return;
    sockets.retire(ws,CLOSE.peerLeft,'not joined');
    return this.#free(pc,owner);
  }

  #free(pc:Pc,owner:LocalOwner) {
    const {state}=this.#r;
    const {candidate,...idle}=owner;
    pc.ws.serializeAttachment({...pc.attachment,local:idle});
    trySend(pc.ws,'left:'+candidate!.id);
    return state.storage.setAlarm(pc.attachment.expiresAt);
  }

  async alarm(pc:Pc) {
    const {state,sockets,deps}=this.#r;
    const {local,expiresAt,pairedUntil,joins}=pc.attachment;
    const end=joins?pairedUntil!:expiresAt;
    if(deps.now()>=end) {
      sockets.closeAll(joins?CLOSE.lifetime:CLOSE.expired,'expired');
      return true;
    }
    const phone=sockets.live('phone')[0];
    const due=local?.candidate?.deadline;
    if(due!==undefined && deps.now()>=due) {
      if(phone) await this.leave(phone);
      else await this.#free(pc,local!);
    }
    else await state.storage.setAlarm(due??end);
    return false;
  }

  // A reply may cross a departure and the next candidate's first frame.
  // Strip the computer-only address before forwarding the sealed payload.
  #reply(data:ArrayBuffer,id:string){
    const prefix=new TextEncoder().encode('reply:'+id+':');
    const bytes=new Uint8Array(data);
    if(bytes.length<=prefix.length || !prefix.every((b,i)=>b===bytes[i])) return;
    return data.slice(prefix.length);
  }

  // Only the two handshake messages and the sealed phone hello precede
  // confirmation. Reject stale confirmations without disturbing a new caller.
  async handle(pc:Pc, ws:RoomSocket, data:string|ArrayBuffer, valid:boolean) {
    const {deps}=this.#r;
    const pending=pc.attachment.local!.candidate;
    const now=deps.now();
    if(now>=(pc.attachment.joins?pc.attachment.pairedUntil!:pc.attachment.expiresAt)) return 'expired';
    if(valid && ws===pc.ws && data==='saving' && pc.attachment.local!.pair && pc.attachment.joins){
      await this.#saving(pc,now);
      return 'handled';
    }
    if(!pending) return ws===pc.ws && typeof data==='string' && data.startsWith('confirm:')?'handled':'pass';
    return this.#handshake(pc,ws,data,valid);
  }

  // After both approvals the room is closed to claims. Only the storage
  // exchange can run past the entry deadline, even after hibernation.
  async #saving(pc:Pc,now:number){
    const owner=pc.attachment.local!;
    if(owner.saving) return;
    const pairedUntil=now+10000;
    pc.ws.serializeAttachment({...pc.attachment,pairedUntil,local:{...owner,saving:true}});
    await this.#r.state.storage.setAlarm(pairedUntil);
  }

  async #handshake(pc:Pc,ws:RoomSocket,data:string|ArrayBuffer,valid:boolean) {
    const {sockets,deps}=this.#r;
    const owner=pc.attachment.local!;
    const pending=owner.candidate!;
    const phone=sockets.live('phone')[0];
    if(!phone) return 'handled';
    if(deps.now()>=pending.deadline || !valid) {
      await this.leave(phone);
      return 'handled';
    }
    if(ws===pc.ws){
      if(typeof data==='string'){
        if(data==='confirm:'+pending.id && pending.step===3) await this.#confirm(pc,phone,owner,pending);
        return 'handled';
      }
      const reply=this.#reply(data,pending.id);
      if(!reply) return 'handled';
      data=reply;
    }
    if(typeof data==='string' || pending.step>=3 || (ws===pc.ws)!==(pending.step===1)){
      await this.leave(phone);
      return 'handled';
    }
    pc.ws.serializeAttachment({...pc.attachment,local:{...owner,candidate:{...pending,step:pending.step+1}}});
    // Deliver to that exact socket before yielding. Another candidate may
    // already be waiting when an asynchronous handler returns.
    if(!trySend(ws===pc.ws?phone:pc.ws,data)) await this.leave(phone);
    return 'handled';
  }

  async #confirm(pc:Pc,phone:RoomSocket,owner:LocalOwner,pending:Candidate) {
    const {state,deps,sockets,rooms}=this.#r;
    pc.ws.serializeAttachment({...pc.attachment,local:{...owner,candidate:{...pending,step:4}}});
    const {room,account,lease,origin}=owner;
    const expiresAt=pc.attachment.expiresAt;
    const status=await accountCall(rooms,account,{op:'phone',room,lease,expiresAt},origin).catch(()=>503);
    // The join can re-adopt a released lease while we await the ledger.
    // Cancel only this retired computer's lease, never a successor's.
    if(sockets.pc()?.ws!==pc.ws || deps.now()>=expiresAt){
      if(status===204) await accountCall(rooms,account,{op:'cancel-join',room,lease},origin).catch(()=>{});
      return;
    }
    if(sockets.live('phone')[0]!==phone) return;
    if(status!==204 || deps.now()>=pending.deadline) return this.leave(phone);
    pc.ws.serializeAttachment({...pc.attachment,local:{room,account,lease,origin,pair:false},joins:1,pairedUntil:expiresAt});
    trySend(pc.ws,'peer-joined');
    await state.storage.setAlarm(expiresAt);
  }
}
