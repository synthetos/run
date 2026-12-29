/** A fake Hibernation API server socket that records what the pendant room sends and how it closes it. */
import type { RoomSocket } from '../src/pendantSockets.ts';

export class FakeSocket implements RoomSocket {
  readonly sent: (string | ArrayBuffer)[] = [];
  closed: { code: number | undefined; reason: string | undefined } | null = null;
  #attachment: unknown = null;
  throwOnSend = false;
  /** Every close the room asked for, including ones refused because the socket was already closed. */
  closeCalls = 0;
  /** Every attachment ever written, in order. */
  readonly attachmentLog: unknown[] = [];

  send(message: string | ArrayBuffer): void {
    if (this.throwOnSend || this.closed !== null) throw new Error('socket closed');
    this.sent.push(message);
  }

  close(code?: number, reason?: string): void {
    this.closeCalls += 1;
    if (this.closed !== null) throw new Error('already closed');
    this.closed = { code, reason };
  }

  serializeAttachment(value: unknown): void {
    this.#attachment = structuredClone(value);
    this.attachmentLog.push(structuredClone(value));
  }

  deserializeAttachment(): unknown {
    return structuredClone(this.#attachment);
  }

  /** The kinds of the relay's own notices (text frames) this socket received. */
  notices(): string[] {
    return this.noticeBodies().map((n) => n['relay'] as string);
  }

  /** The relay's notices, parsed. */
  noticeBodies(): Record<string, unknown>[] {
    return this.sent.filter((m): m is string => typeof m === 'string').map((m) => JSON.parse(m) as Record<string, unknown>);
  }

  /** The relayed (binary) frames this socket received. */
  frames(): ArrayBuffer[] {
    return this.sent.filter((m): m is ArrayBuffer => typeof m !== 'string');
  }
}
