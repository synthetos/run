import type { AuthEnv } from './authConfig.ts';
import { Revocation } from './pendantRevocation.ts';
import { accountCall } from './pendantLedger.ts';
import { JOIN_WINDOW_MS, PAIRED_LIFETIME_MS } from './pendantLimits.ts';
import { CLOSE, sameHash } from './pendantProtocol.ts';
import { LocalAdmission } from './pendantLocalAdmission.ts';
import { LOCAL_PROTOCOL, PENDANT_PROTOCOL, SUBJECT_LABEL } from './pendantProtocolV2.ts';
import type { RoomDeps } from './pendantRoom.ts';
import type { PendantNamespace } from './pendantRoute.ts';
import { type PcAttachment, type RoomSockets, type RoomState, trySend } from './pendantSockets.ts';

const OWNER = 'v2-owner';
const UNUSED = 30 * 86400000;
type Owner = { version:string; account: string; room: string; lease: string; until: number; pair: boolean; origin: string };
type Phone = {sid:string; clientId:string};
type Resources = { state: RoomState; sockets: RoomSockets; deps: RoomDeps; rooms: PendantNamespace; accounts:AuthEnv['ACCOUNTS'] };
const refuse = (status: number) => new Response(null, { status });

// Only an absent header denotes a browser. Reject malformed metadata before accepting a socket.
function phoneMetadata(header:string|null):Phone|null|undefined {
  if (header===null) return undefined;
  try {
    const value=JSON.parse(decodeURIComponent(header)) as Record<string,unknown>|null;
    if (!value || Object.keys(value).sort().join()!=='clientId,sid') return null;
    const {sid,clientId}=value;
    if (typeof sid!=='string' || !sid) return null;
    if (clientId!=='run-pendant-android' && clientId!=='run-pendant-ios') return null;
    return {sid,clientId};
  } catch {
    return null;
  }
}

export class V2Room {
  readonly #r: Resources;
  readonly local:LocalAdmission;
  #busy = false;
  readonly #checks:Revocation;
  constructor(resources: Resources) {
    this.#r = resources;
    this.local=new LocalAdmission(resources);
    this.#checks = new Revocation(resources);
  }

  signedOut() { return this.#checks.signedOut(); }

  // A PC can already hold a lease while its socket is still being accepted.
  occupied() {
    return this.#busy || this.#r.sockets.live('pc').length > 0;
  }

  async fetch(request: Request, hash: string): Promise<Response> {
    const { pathname, origin } = new URL(request.url);
    const account = request.headers.get('x-account');
    const room = request.headers.get('x-room');
    if (!account || !room || !/^\/[ps]\/(pc|phone)$/.test(pathname)) return refuse(403);
    if (this.#busy) return refuse(409);
    this.#busy = true;
    try {
      const pair = pathname.startsWith('/p/');
      const owner = await this.#owner();
      if (owner && (!sameHash(owner.account,account) || owner.room !== room || owner.pair !== pair)) return refuse(403);
      if (pathname.endsWith('/phone')) {
        if (!owner) return refuse(404);
        return await this.#admit(owner,hash,request.headers.get('x-phone'));
      }
      if (pair && owner) return refuse(410);
      const lease = crypto.randomUUID();
      const until = this.#r.deps.now() + UNUSED;
      // A close or alarm after hibernation has no request. Keep only its origin.
      return await this.#open({ version:SUBJECT_LABEL, account, room, lease, until, pair, origin }, hash);
    } finally {
      this.#busy = false;
    }
  }

  async #owner() {
    const owner = await this.#r.state.storage.get(OWNER) as Owner | undefined;
    return owner?.version === SUBJECT_LABEL ? owner : undefined;
  }

  async #charge(owner: Owner, op: 'pc' | 'phone' | 'release' | 'cancel-join', expiresAt?: number) {
    if (owner.pair) return 204;
    return accountCall(this.#r.rooms, owner.account, { op, room: owner.room, lease: owner.lease, expiresAt }, owner.origin);
  }

  async #open(owner: Owner, joinHash: string) {
    const { sockets, deps, state } = this.#r;
    const openedAt = deps.now();
    const expiresAt = openedAt + (owner.pair ? JOIN_WINDOW_MS : PAIRED_LIFETIME_MS);
    const status = await this.#charge(owner, 'pc');
    if (status !== 204) return refuse(status);
    sockets.closeAll(this.signedOut() ? CLOSE.signedOut : CLOSE.peerLeft, 'replaced');
    try {
      await state.storage.put(OWNER, owner);
      await state.storage.setAlarm(expiresAt);
      const repeat = await this.#checks.repeat();
      const local=owner.room.startsWith('local:');
      const { server, response } = deps.upgrade(local?LOCAL_PROTOCOL:PENDANT_PROTOCOL);
      state.acceptWebSocket(server, ['pc','v2']);
      server.serializeAttachment({ role:'pc', openedAt, expiresAt, joins:0, joinHash, ...(local?{local:owner}:{}) } satisfies PcAttachment);
      if (repeat) trySend(server,'peer-signed-out');
      return response;
    } catch (error) {
      sockets.closeAll(CLOSE.peerLeft, 'not opened');
      await this.#charge(owner, 'release');
      throw error;
    }
  }

  async #admit(owner:Owner,hash:string,header:string|null) {
    const phone=phoneMetadata(header);
    if (phone===null) return refuse(403);
    if (phone && await this.#checks.refused(phone.sid)) return refuse(403);
    return this.#join(owner,hash,phone);
  }

  async #join(owner: Owner, hash: string, phone?:Phone) {
    const { sockets, deps, state } = this.#r;
    const pc = sockets.pc();
    if (!pc || deps.now() >= pc.attachment.expiresAt) return refuse(owner.pair ? 403 : 404);
    if (!sameHash(hash, pc.attachment.joinHash)) return refuse(403);
    if (pc.attachment.joins || sockets.live('phone').length) return refuse(409);
    const status = await this.#charge(owner, 'phone', pc.attachment.expiresAt);
    if (status !== 204) return refuse(status);
    if (sockets.pc()?.ws !== pc.ws || deps.now() >= pc.attachment.expiresAt) {
      await this.#charge(owner, 'cancel-join');
      return refuse(409);
    }
    const now = deps.now();
    const pairedUntil = owner.pair ? now + PAIRED_LIFETIME_MS : pc.attachment.expiresAt;
    const { server, response } = deps.upgrade(PENDANT_PROTOCOL);
    try {
      state.acceptWebSocket(server, ['phone','v2']);
      server.serializeAttachment({ role:'phone', openedAt:now, ...phone, next:now, pending:!!phone });
      pc.ws.serializeAttachment({ ...pc.attachment, joins:1, pairedUntil });
      await this.#checks.joined();
      // Schedule the first lookup outside the upgrade. A held app link
      // already carries handshake, Status and stops in both directions.
      await state.storage.setAlarm(phone ? now : pairedUntil);
      if (!phone) trySend(pc.ws,'peer-joined');
      trySend(server,'joined');
      return response;
    } catch (error) {
      sockets.closeAll(CLOSE.peerLeft, 'not joined');
      await this.#charge(owner, 'release');
      throw error;
    }
  }

  async ended(): Promise<boolean> {
    const owner = await this.#owner();
    if (!owner) return false;
    if (this.#r.sockets.pc()) return true;
    await this.#r.state.storage.setAlarm(owner.until);
    await this.#charge(owner, 'release');
    return true;
  }

  async alarm(): Promise<boolean> {
    const { state, deps, sockets } = this.#r;
    const owner = await this.#owner();
    if (!owner) return false;
    const pc = sockets.pc();
    if(pc?.attachment.local) {
      if(await this.local.alarm(pc)) await this.ended();
    } else if (pc) {
      const end = pc.attachment.joins ? pc.attachment.pairedUntil! : pc.attachment.expiresAt;
      if (deps.now() < end) await this.#checks.schedule(end,deps.now(),async()=> (await this.#owner())?.lease===owner.lease);
      else {
        const code=pc.attachment.joins ? CLOSE.lifetime : CLOSE.expired;
        sockets.closeAll(this.signedOut() ? CLOSE.signedOut : code, 'expired');
        await this.ended();
      }
    } else {
      if (owner.until <= deps.now()) await Promise.all([state.storage.delete(OWNER),this.#checks.forget()]);
      else await state.storage.setAlarm(owner.until);
    }
    return true;
  }
}
