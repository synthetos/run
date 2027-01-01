import { unpack, type Context } from '../../../../../packages/pendant-wire/src/packing.ts';

type Channel = Context['channel'];
type Open = Readonly<{
  kind: 'open'; session: string; pendantId: string; n: number;
  clientKind: 2 | 3; features: number; choices: number;
}>;
type Close = { kind: 'close'; session: string; reason: number };
export type Input =
  | Open | Close
  | { kind:'received'; session:string }
  | { kind:'admission'; session:string; pathGen:number; allowed:boolean }
  | { kind: 'page'; event: 'freeze' | 'resume' | 'discarded' }
  | { kind: 'mark'; n: number }
  | { kind: 'path'; session: string; direct: boolean; relay: boolean; pathGen: number }
  | { kind: 'records'; session: string; channel: Channel; pathGen: number;
      records: NonNullable<ReturnType<typeof unpack>> };

type Fields = Record<string, unknown>;
function uint(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

// Session and pair identifiers are the worker's 16 and 8 bytes in lower-case hex.
function opening(m: Fields, keys: string, session: string): Open | null {
  const { pendantId, n, clientKind, features, choices } = m;
  if (keys !== 'choices,clientKind,features,kind,n,pendantId,session') return null;
  if (typeof pendantId !== 'string' || !/^[0-9a-f]{16}$/.test(pendantId)) return null;
  if (!uint(n) || n === 0 || n === 0xffffffff || (clientKind !== 2 && clientKind !== 3)) return null;
  // Control and Direct only. Choices are a narrowing mask, never authority.
  if (!uint(features) || (features & ~5) !== 0 || !uint(choices) || choices > 1023) return null;
  return Object.freeze({ kind: 'open', session, pendantId, n, clientKind, features, choices });
}

function batch(m: Fields, keys: string, peer: Open, pathGen: number): Input | null {
  const { bytes, channel } = m;
  if (keys !== 'bytes,channel,kind,pathGen,session') return null;
  if (channel !== 'relay' && channel !== 'rt' && channel !== 'cmd' && channel !== 'bulk') return null;
  if (channel !== 'relay' && !(peer.features & 4)) return null;
  if (!(bytes instanceof Uint8Array) || !(bytes.buffer instanceof ArrayBuffer) || bytes.length > 1990) return null;
  const records = unpack({ from: 'phone', channel, features: peer.features, axes: 7 }, bytes);
  if (!records || records.some(r => r.id >= 32)) return null;
  return { kind: 'records', session: peer.session, channel, pathGen, records };
}

function parse(value: unknown, peers: Map<string, Open>): Input | null {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return null;
  const m = value as Fields;
  const keys = Object.keys(m).sort().join(',');
  if (keys === 'kind,n' && m['kind'] === 'mark' && uint(m['n'])) return { kind: 'mark', n: m['n'] };
  if (keys === 'event,kind' && m['kind'] === 'page') {
    const event = m['event'];
    return event === 'freeze' || event === 'resume' || event === 'discarded' ? { kind: 'page', event } : null;
  }
  return sessionInput(m, keys, peers);
}

function sessionInput(m: Fields, keys: string, peers: Map<string, Open>): Input | null {
  const { session, kind, reason } = m;
  if (typeof session !== 'string' || !/^[0-9a-f]{32}$/.test(session)) return null;
  const peer = peers.get(session);
  if (kind === 'open') {
    if (peer || peers.size >= 4 || [...peers.values()].some(p => p.pendantId === m['pendantId'])) return null;
    return opening(m, keys, session);
  }
  if (!peer) return null;
  if (kind === 'close' && keys === 'kind,reason,session' && uint(reason) && reason >= 1 && reason <= 8) {
    return { kind, session, reason };
  }
  return message(peer,m,keys);
}

function message(peer:Open,m:Fields,keys:string):Input|null {
  const {kind,pathGen,direct,relay}=m;
  if(kind==='admission' || kind==='received') return peer.features===5?authority(m,keys,peer.session):null;
  if(!uint(pathGen)) return null;
  if (kind === 'records') return batch(m, keys, peer, pathGen);
  return pathInput(keys, { kind, direct, relay }, peer, pathGen);
}

function authority(m:Fields,keys:string,session:string):Input|null {
  const {kind,pathGen}=m;
  if(kind==='received' && keys==='kind,session') return {kind,session};
  if(kind==='admission' && keys==='allowed,kind,pathGen,session' &&
    uint(pathGen) && pathGen>0 && typeof m['allowed']==='boolean') return {kind,session,pathGen,allowed:m['allowed']};
  return null;
}

function pathInput(keys: string, m: Fields, peer: Open, pathGen: number): Input | null {
  const { kind, direct, relay } = m;
  if (keys !== 'direct,kind,pathGen,relay,session' || kind !== 'path') return null;
  if (typeof direct !== 'boolean' || typeof relay !== 'boolean' || (direct && !(peer.features & 4))) return null;
  return { kind, session: peer.session, direct, relay, pathGen };
}

// No installation in the worker. The future gate must still check generation,
// freshness, grants and machine state. A rejected message delivers nothing.
export function controlPort(receive: (input: Input) => void) {
  const peers = new Map<string, Open>();
  let disposed = false;
  function accept(value: unknown): boolean {
    if (disposed) return false;
    let input: Input | null;
    try { input = parse(value, peers); } catch { return false; }
    if (!input) return false;
    if (input.kind === 'open') peers.set(input.session, input);
    if (input.kind === 'close') peers.delete(input.session);
    receive(input);
    return true;
  }
  return { accept, dispose() { disposed = true; peers.clear(); } };
}

type Output =
  | {kind:'owner';session:string|null}
  | {kind:'firmware';needsFirmware:boolean}
  | {kind:'gesture';session:string;gesture:number}
  | {kind:'event';session:string;code:number;arg:number}
  | Close
  | { kind: 'send'; session: string; class: 'state'; channel: 'rt'; pathGen: number; bytes: Uint8Array }
  | { kind: 'send'; session: string; class: 'command' | 'stop'; channel: Channel; bytes: Uint8Array }
  | { kind: 'snapshot'; mark: number; type: 'status' | 'info' | 'event'; bytes: Uint8Array };

// Only the worker bootstrap supplies the private endpoint.
// In particular this is never registered as a page RPC or a global listener.
export function bindControlPort(port: MessagePort, receive: (input: Input) => void) {
  const parser = controlPort(receive);
  let closed = false;
  function dispose() {
    if (closed) return;
    closed = true;
    parser.dispose();
    port.onmessage = null;
    port.onmessageerror = null;
    port.close();
  }
  port.onmessageerror = dispose;
  port.onmessage = event => { parser.accept(event.data); };
  return {
    dispose,
    post(value: Output) {
      if (closed) return false;
      port.postMessage(value);
      return true;
    },
  };
}
