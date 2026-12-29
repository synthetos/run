import { Handshake } from './handshake.ts';
import { credentials } from './keys.ts';
import type { Message, Side, Watch } from './messages.ts';
import type { Frames } from './seal.ts';

const PROTOCOL = 'run-pendant.v1';
const TICK_MS = 500;
const SILENCE_MS = 1500;

interface Listener {
  state(event: 'open' | 'joined' | 'refused' | 'ready' | 'closed'): void;
  watch(message: Watch): void;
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
  #deadline = performance.now() + 120_000;
  #timeout: ReturnType<typeof setTimeout> | undefined;
  readonly #timer = setInterval(() => this.#tick(), TICK_MS);

  constructor(socket: WebSocket, side: Side, listener: Listener, handshake: Handshake) {
    this.#socket = socket;
    this.#side = side;
    this.#listener = listener;
    this.#handshake = handshake;
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => {
      if (socket.protocol !== PROTOCOL) return this.close();
      if (!this.#closed) listener.state('open');
    };
    socket.onclose = socket.onerror = () => this.close();
    socket.onmessage = ({ data }: MessageEvent<unknown>) => this.#enqueue(() => this.#receive(data));
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    clearInterval(this.#timer);
    clearTimeout(this.#timeout);
    this.#handshake = undefined;
    this.#frames = undefined;
    this.#socket.close();
    this.#listener.state('closed');
  }

  send(message: Watch): boolean {
    const channel = this.#frames;
    if (this.#side !== 'pc' || !this.#ready || !channel || this.#expired()) return false;
    this.#enqueue(() => this.#send(channel, message));
    return !this.#closed;
  }

  #arm(duration: number): void {
    clearTimeout(this.#timeout);
    this.#deadline = performance.now() + duration;
    this.#timeout = setTimeout(() => this.close(), duration);
  }

  #expired(): boolean {
    if (performance.now() >= this.#deadline) this.close();
    return this.#closed;
  }

  #tick(): void {
    const channel = this.#frames;
    if (!this.#expired() && channel && this.#ready) this.#enqueue(() => this.#send(channel, { kind: 'tick' }));
  }

  // Preserve WebSocket order across async crypto. Bound both JS work and
  // transport backlog, and fence completions after close or a suspended tab.
  #enqueue(work: () => Promise<void>): void {
    if (this.#expired()) return;
    if (++this.#pending > 100) return this.close();
    this.#queue = this.#queue.then(async () => {
      if (!this.#expired()) await work();
      this.#pending--;
    }).catch(() => this.close());
  }

  #write(bytes: Uint8Array<ArrayBuffer>): void {
    if (this.#expired()) return;
    if (this.#socket.readyState !== 1 || this.#socket.bufferedAmount > 65536) return this.close();
    this.#socket.send(bytes);
  }

  async #send(channel: Frames, message: Message): Promise<void> {
    this.#write(await channel.seal(message));
  }

  async #notice(text: string): Promise<void> {
    if (text.length > 256) return this.close();
    const { relay } = JSON.parse(text) as { relay: unknown };
    if (relay === 'join-refused' && this.#side === 'pc') return this.#listener.state('refused');
    const expected = this.#side === 'pc' ? 'peer-joined' : 'joined';
    if (this.#joined || relay !== expected) return this.close();
    this.#joined = true;
    this.#arm(10_000);
    this.#listener.state('joined');
    if (this.#side === 'pc' && this.#handshake) this.#write(await this.#handshake.start());
  }

  async #receive(data: unknown): Promise<void> {
    if (typeof data === 'string') return this.#notice(data);
    if (!this.#joined || !(data instanceof ArrayBuffer)) return this.close();
    const bytes = new Uint8Array(data);
    if (this.#handshake) {
      const result = await this.#handshake.receive(bytes);
      if (this.#expired()) return;
      if (result.reply) this.#write(result.reply);
      if (result.channel && !this.#closed) {
        this.#handshake = undefined;
        this.#frames = result.channel;
        await this.#send(result.channel, { kind: 'tick' });
      }
      return;
    }
    const message = await this.#frames?.open(bytes);
    if (!message || this.#expired()) return;
    if (message.kind !== 'tick') {
      if (!this.#ready) return this.close();
      return this.#listener.watch(message);
    }
    this.#arm(SILENCE_MS);
    if (!this.#ready) {
      this.#ready = true;
      this.#listener.state('ready');
    }
  }
}
