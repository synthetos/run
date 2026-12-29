export class Wire {
  protocol = 'run-pendant.v1';
  binaryType = 'blob';
  bufferedAmount = 0;
  readyState = 1;
  onopen = () => {};
  onmessage = (_event: { data: unknown }) => {};
  onerror = () => {};
  onclose = (_event: { code: number }) => {};
  sent: Uint8Array<ArrayBuffer>[] = [];
  written = signal();
  peer?: Wire;
  closes = 0;
  url: string;
  protocols: string[];

  constructor(url: string, protocols: string[]) {
    this.url = url;
    this.protocols = protocols;
    wires.push(this);
  }

  send(bytes: Uint8Array<ArrayBuffer>) {
    this.sent.push(bytes);
    this.written.resolve();
    const data = bytes.slice().buffer;
    void Promise.resolve().then(() => this.peer?.onmessage({ data }));
  }

  close() {
    this.closes++;
    this.readyState = 3;
    this.onclose({ code: 1000 });
    this.peer?.onclose({ code: 4002 });
  }

  notice(relay: string) {
    this.onmessage({ data: JSON.stringify({ relay, at: 0, peerSince: 0 }) });
  }
}

export const wires: Wire[] = [];
export const log = { kind: 'log', line: 'ok' } as const;

export function signal() {
  let done = () => {};
  const promise = new Promise<void>((resolve) => { done = resolve; });
  return { promise, resolve: () => done() };
}
