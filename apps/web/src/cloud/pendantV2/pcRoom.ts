import { digest, type Bytes } from './crypto.ts';
import { RoomRetry, type Notify } from './roomRetry.ts';
import { PeerGrants, type GrantSink, type Limits } from './peerGrants.ts';


const label = new TextEncoder().encode('run-pendant room');
const token = (bytes: Bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');

type Events = GrantSink & {
  candidate?:(message:string,send:(answer:string)=>void)=>void;
  notice(value: 'peer-joined' | 'join-refused'): void;
  frame(bytes: Bytes): void;
  /** Only this relay path ended. A live direct session remains independent. */
  ended(): void;
  retainDirect?(): boolean;
  /** The host must also end direct sessions and discard account state. */
  signedOut(): void;
};

/** One worker-owned session-room dialer per pairing. No page or machine port. */
export class PcRoom {
  readonly #retry = new RoomRetry();
  readonly #subject: string;
  readonly #events: Events;
  readonly #grants: PeerGrants;
  #ws: WebSocket | undefined;
  #generation = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #check: AbortController | undefined;

  constructor(subject: string, events: Events) {
    this.#subject = subject;
    this.#events = events;
    this.#grants = new PeerGrants(events);
  }

  get caps() { return this.#grants.caps; }
  setGrants(limits:Limits) { this.#grants.set(limits); }

  async start(joinHash: Bytes) {
    this.stop();
    this.#grants.awaitingPeer();
    if (joinHash.length !== 32 || !this.#subject) throw new RangeError();
    const generation = this.#generation;
    const hash = joinHash.slice();
    const id = token((await digest(new Uint8Array([...label, ...hash]))).slice(0,16));
    const offer = token(hash);
    hash.fill(0);
    if (generation !== this.#generation) return;
    const url = new URL((this.#events.candidate?'/api/pendant/local/s/':'/api/pendant/s/') + id + '/pc', location.origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    let opening: Promise<void> | undefined;
    this.#retry.start(notify => {
      let close: (()=>void) | undefined;
      opening = this.#current(generation, () => {
        try { close = this.#dial(url.href,offer,notify); }
        catch { notify('local'); }
      },notify);
      return () => {
        this.#cancelCheck();
        close?.();
      };
    });
    await opening;
  }

  wake() { this.#retry.wake(); }

  stop() {
    this.#generation++;
    this.#cancelCheck();
    this.#retry.stop();
  }

  #cancelCheck() {
    clearTimeout(this.#timer);
    this.#check?.abort();
    this.#check = undefined;
  }

  send(bytes: Bytes): boolean {
    if (!this.#ws || bytes.byteLength > 2048) return false;
    try {
      this.#ws.send(bytes);
      return true;
    } catch {
      return false;
    }
  }

  async #grant(signal:AbortSignal):Promise<'allowed'|'signedOut'|'disabled'|'unavailable'> {
    try {
      const result = await fetch('/api/session', {
        cache:'no-store', mode:'same-origin', redirect:'error', signal,
      });
      if (result.ok) {
        const { account, unavailable, pendantV2 } = await result.json() as {
          pendantV2?: true;
          account?: { subject:string; canConnect:boolean }; unavailable?: boolean;
        };
        if (unavailable) return 'unavailable';
        if (account?.subject !== this.#subject || account.canConnect !== true) return 'signedOut';
        return pendantV2 === true ? 'allowed' : 'disabled';
      }
    } catch {
      // A transport error does not establish a sign-out. The relay checks every new opening.
    }
    return 'unavailable';
  }

  async #current(generation: number, start?: () => void, notify?: Notify): Promise<void> {
    const controller = new AbortController();
    this.#check = controller;
    // RoomRetry bounds a dial including its grant check. Only live checks need a separate timeout.
    if (!start) this.#timer = setTimeout(() => controller.abort(), 5000);
    const grant = await this.#grant(controller.signal);
    if (generation !== this.#generation || this.#check !== controller) return;
    this.#check = undefined;
    clearTimeout(this.#timer);
    if (grant === 'signedOut') {
      this.stop();
      this.#events.signedOut();
      return;
    }
    if (start && grant === 'unavailable') {
      notify?.('local');
      return;
    }
    if (grant === 'disabled') {
      this.stop();
      this.#events.ended();
      return;
    }
    this.#timer = setTimeout(() => { void this.#current(generation); },30000);
    start?.();
  }

  #dial(url: string, offer: string, notify: Notify) {
    const protocol=this.#events.candidate?'run-pendant.local.v2':'run-pendant.v2';
    const ws = new WebSocket(url, [protocol, offer]);
    ws.binaryType = 'arraybuffer';
    let retired = false;
    const finish = () => {
      if (retired) return;
      const open = this.#ws === ws;
      if (open && this.#events.retainDirect?.()) {
        // Continue the account checks even though this session no longer needs a dialer.
        this.#retry.stop();
        this.#timer = setTimeout(() => { void this.#current(this.#generation); },30000);
        return;
      }
      notify(open ? 'closed' : 'local');
      if (open) this.#events.ended();
    };
    ws.onopen = () => {
      if (retired) return;
      if (ws.protocol !== protocol) return notify('refused');
      this.#grants.awaitingPeer();
      this.#ws = ws;
      notify('open');
    };
    ws.onclose = ws.onerror = finish;
    ws.onmessage = ({ data }) => {
      if (retired || this.#ws !== ws) return;
      if (this.#events.candidate && typeof data==='string' && /^(candidate|left):[a-z0-9-]{1,36}$/.test(data)) {
        this.#events.candidate(data,answer=>{if(!retired && this.#ws===ws) ws.send(answer);});
      } else if (data === 'peer-signed-out') this.#grants.signedOut();
      else if (data === 'peer-joined' || data === 'join-refused') {
        if (data === 'peer-joined') this.#grants.joined();
        this.#events.notice(data);
      }
      else if (data instanceof ArrayBuffer && data.byteLength <= 2048) this.#events.frame(new Uint8Array(data));
      else if (data !== 'pong') finish();
    };
    return () => {
      retired = true;
      if (this.#ws === ws) this.#ws = undefined;
      ws.close();
    };
  }
}
