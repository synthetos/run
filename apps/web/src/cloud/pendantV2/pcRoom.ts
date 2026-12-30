import { digest, type Bytes } from './crypto.ts';
import { RoomRetry, type Notify } from './roomRetry.ts';

const protocol = 'run-pendant.v2';
const label = new TextEncoder().encode('run-pendant room');
const token = (bytes: Bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');

type Events = {
  notice(value: 'peer-joined' | 'join-refused'): void;
  frame(bytes: Bytes): void;
  /** Only this relay path ended. A live direct session remains independent. */
  ended(): void;
  /** The host must also end direct sessions and discard account state. */
  signedOut(): void;
};

/** One worker-owned session-room dialer per pairing. No page or machine port. */
export class PcRoom {
  readonly #retry = new RoomRetry();
  readonly #subject: string;
  readonly #events: Events;
  #ws: WebSocket | undefined;
  #generation = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #check: AbortController | undefined;

  constructor(subject: string, events: Events) {
    this.#subject = subject;
    this.#events = events;
  }

  async start(joinHash: Bytes) {
    this.stop();
    if (joinHash.length !== 32 || !this.#subject) throw new RangeError();
    const generation = this.#generation;
    const hash = joinHash.slice();
    const id = token((await digest(new Uint8Array([...label, ...hash]))).slice(0,16));
    const offer = token(hash);
    hash.fill(0);
    if (generation !== this.#generation) return;
    const url = new URL('/api/pendant/s/' + id + '/pc', location.origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    await this.#current(generation, () => this.#retry.start(notify => this.#dial(url.href, offer, notify)));
  }

  wake() { this.#retry.wake(); }

  stop() {
    this.#generation++;
    clearTimeout(this.#timer);
    this.#check?.abort();
    this.#retry.stop();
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

  async #current(generation: number, start?: () => void): Promise<void> {
    const controller = new AbortController();
    this.#check = controller;
    const timeout = setTimeout(() => controller.abort(), 5000);
    let allowed: boolean | undefined;
    let enabled = false;
    try {
      const result = await fetch('/api/session', {
        cache:'no-store', mode:'same-origin', redirect:'error', signal: controller.signal,
      });
      if (result.ok) {
        const { account, unavailable, pendantV2 } = await result.json() as {
          pendantV2?: true;
          account?: { subject:string; canConnect:boolean }; unavailable?: boolean;
        };
        if (!unavailable) allowed = account?.subject === this.#subject && account.canConnect === true;
        enabled = pendantV2 === true;
      }
    } catch {
      // A transport error does not establish a sign-out. The relay checks every new opening.
    } finally {
      clearTimeout(timeout);
    }
    if (generation !== this.#generation) return;
    if (allowed === false) {
      this.stop();
      this.#events.signedOut();
      return;
    }
    if (start && allowed === undefined) {
      this.#timer = setTimeout(() => { void this.#current(generation, start); }, 1000);
      return;
    }
    if (start && !enabled) {
      this.stop();
      this.#events.ended();
      return;
    }
    this.#timer = setTimeout(() => { void this.#current(generation); },30000);
    start?.();
  }

  #dial(url: string, offer: string, notify: Notify) {
    const ws = new WebSocket(url, [protocol, offer]);
    ws.binaryType = 'arraybuffer';
    let retired = false;
    const finish = () => {
      if (retired) return;
      const open = this.#ws === ws;
      notify(open ? 'closed' : 'local');
      if (open) this.#events.ended();
    };
    ws.onopen = () => {
      if (retired) return;
      if (ws.protocol !== protocol) return notify('refused');
      this.#ws = ws;
      notify('open');
    };
    ws.onclose = ws.onerror = finish;
    ws.onmessage = ({ data }) => {
      if (retired || this.#ws !== ws) return;
      if (data === 'peer-joined' || data === 'join-refused') this.#events.notice(data);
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
