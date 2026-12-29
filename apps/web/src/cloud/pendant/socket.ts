import { Outbox, replyBudget } from './budget.ts';
import { Handshake } from './handshake.ts';
import { credentials } from './keys.ts';
import { type Message, ProtocolFault, type Side, type Watch } from './messages.ts';
import { type Frames, prepareWatch } from './seal.ts';

const PROTOCOL = 'run-pendant.v1';
const TICK_MS = 500;
// Four 1 s background timer periods. See docs/pendant/wire-v1.md.
const SILENCE_MS = 4000;

export type Reason = 'local' | 'link-lost' | 'peer-closed' | 'room-gone' | 'check-failed' | ProtocolFault['reason'];

function relayReason(code: number): Reason {
  if (code === 4001 || code === 4003) return 'room-gone';
  if (code === 4002) return 'peer-closed';
  if ([1003, 1009, 4004].includes(code)) return 'check-failed';
  return 'link-lost';
}

export interface Listener {
  state(...event: ['open' | 'joined' | 'refused' | 'ready'] | ['closed', Reason]): void;
  watch(message: Watch): void;
  replied?(): void;
}

/** A relay room opens once. To reconnect, call connect again on each side
 * with a new QR secret. No old records, callbacks or keys cross that boundary.
 * Only ready authenticates the peer. Open is when the PC can display its QR,
 * joined is when it must discard the QR. Closed invalidates all watch data. */
export async function connect(side: Side, secret: Uint8Array<ArrayBuffer>, listener: Listener) {
  const tokens = await credentials(secret);
  const url = new URL('/api/pendant/' + tokens.room + '/' + side, location.origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(url.href, [PROTOCOL, tokens[side]]);
  return new Link(socket, side, listener, new Handshake(side, tokens.key));
}

export type { Link };

class Link {
  readonly #socket: WebSocket;
  readonly #side: Side;
  readonly #listener: Listener;
  #handshake: Handshake | undefined;
  #frames: Frames | undefined;
  #joined = false;
  #ready = false;
  #closed = false;
  #queue = Promise.resolve();
  #pending = 0;
  readonly #outbox = new Outbox();
  readonly #allowReply = replyBudget();
  #deadline = performance.now() + 120_000;
  #timeout: ReturnType<typeof setTimeout> | undefined;
  readonly #timer: ReturnType<typeof setInterval> | undefined;

  constructor(socket: WebSocket, side: Side, listener: Listener, handshake: Handshake) {
    this.#socket = socket;
    this.#side = side;
    this.#listener = listener;
    this.#handshake = handshake;
    this.#timeout = setTimeout(() => this.#end('room-gone'), 120_000);
    if (side === 'phone') this.#timer = setInterval(() => this.#tick(), TICK_MS);
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => {
      if (socket.protocol !== PROTOCOL) return this.#end('version-mismatch');
      if (!this.#closed) this.#notify(() => listener.state('open'));
    };
    socket.onclose = ({ code }) => this.#end(relayReason(code));
    socket.onerror = () => this.#end('link-lost');
    socket.onmessage = ({ data }: MessageEvent<unknown>) => this.#enqueue(() => this.#receive(data));
  }

  #notify(callback: () => void): void {
    try {
      callback();
    } catch {
      this.#end('local');
    }
  }

  close(): void {
    this.#end('local');
  }

  #end(reason: Reason): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#outbox.clear();
    clearInterval(this.#timer);
    clearTimeout(this.#timeout);
    this.#handshake = undefined;
    this.#frames = undefined;
    this.#socket.close();
    this.#notify(() => this.#listener.state('closed', reason));
  }

  send(message: Watch): boolean {
    const channel = this.#frames;
    if (this.#side !== 'pc' || !this.#ready || !channel || this.#expired()) return false;
    const value = prepareWatch(message);
    if (!value) return false;
    const schedule = () => this.#enqueue(() => this.#outbox.drain(item => this.#send(channel, item), schedule));
    return this.#outbox.push(value, schedule) && !this.#closed;
  }

  #arm(duration: number): void {
    clearTimeout(this.#timeout);
    this.#deadline = performance.now() + duration;
    this.#timeout = setTimeout(() => this.#end('link-lost'), duration);
  }

  #expired(): boolean {
    if (performance.now() >= this.#deadline) this.#end(this.#joined ? 'link-lost' : 'room-gone');
    return this.#closed;
  }

  #tick(): void {
    const channel = this.#frames;
    if (!this.#expired() && channel && this.#ready) {
      this.#enqueue(() => this.#send(channel, { kind: 'tick' }));
    }
  }

  // Preserve WebSocket order across async crypto. Bound both JS work and
  // transport backlog, and fence completions after close or a suspended tab.
  #enqueue(work: () => Promise<void>): void {
    if (this.#expired()) return;
    if (++this.#pending > 100) return this.#end('link-lost');
    this.#queue = this.#queue.then(async () => {
      if (!this.#expired()) await work();
      this.#pending--;
    }).catch((error: unknown) => this.#end(error instanceof ProtocolFault ? error.reason : 'check-failed'));
  }

  #write(bytes: Uint8Array<ArrayBuffer>): void {
    if (this.#expired()) return;
    if (this.#socket.readyState !== 1 || this.#socket.bufferedAmount > 65536) return this.#end('link-lost');
    this.#socket.send(bytes);
  }

  async #send(channel: Frames, message: Message): Promise<void> {
    this.#write(await channel.seal(message));
  }

  async #notice(text: string): Promise<void> {
    if (text.length > 256) return this.#end('check-failed');
    const { relay } = JSON.parse(text) as { relay: unknown };
    if (relay === 'join-refused' && this.#side === 'pc') return this.#notify(() => this.#listener.state('refused'));
    const expected = this.#side === 'pc' ? 'peer-joined' : 'joined';
    if (relay === 'peer-absent') return this.#end('peer-closed');
    if (this.#joined || relay !== expected) return this.#end('check-failed');
    this.#joined = true;
    this.#arm(10_000);
    this.#notify(() => this.#listener.state('joined'));
    if (this.#side === 'pc' && this.#handshake) this.#write(await this.#handshake.start());
  }

  async #receive(data: unknown): Promise<void> {
    if (typeof data === 'string') return this.#notice(data);
    if (!this.#joined || !(data instanceof ArrayBuffer)) return this.#end('check-failed');
    const bytes = new Uint8Array(data);
    if (this.#frames) return this.#record(this.#frames, bytes);
    const result = await this.#handshake?.receive(bytes);
    if (this.#expired() || !result) return;
    if (result.reply) this.#write(result.reply);
    if (result.channel && !this.#closed) {
      this.#handshake = undefined;
      this.#frames = result.channel;
      if (this.#side === 'phone') await this.#send(result.channel, { kind: 'tick' });
    }
  }

  async #record(channel: Frames, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    const message = await channel.open(bytes);
    if (this.#expired()) return;
    if (message.kind !== 'tick') {
      if (!this.#ready) return this.#end('check-failed');
      return this.#notify(() => this.#listener.watch(message));
    }
    this.#arm(SILENCE_MS);
    if (this.#side === 'pc') {
      if (!this.#allowReply(performance.now())) return this.#end('check-failed');
      await this.#send(channel, { kind: 'tick' });
      if (this.#expired()) return;
      if (this.#ready) this.#notify(() => this.#listener.replied?.());
    }
    if (!this.#ready) {
      this.#ready = true;
      this.#notify(() => this.#listener.state('ready'));
    }
  }
}
