import { agree, generate, type Bytes } from './crypto.ts';
import { Symmetric } from './symmetric.ts';

export type Mode = 'pair' | 'session';
type Local = Awaited<ReturnType<typeof generate>>;
type Options = { pc: boolean; room: string; local: Local } &
  ({ mode: 'pair'; psk: Bytes; computerApproved?: boolean } | { mode: 'session'; remote: Bytes; kind: number });

export class HandshakeFault extends Error {
  readonly code: 'ProtocolError' | 'Closed';
  constructor(code: 'ProtocolError' | 'Closed' = 'ProtocolError') {
    super(code);
    this.code = code;
  }
}

export function prologue(mode: Mode, room: string) {
  if (room.length !== 22 || !/^[A-Za-z0-9_-]{21}[AQgw]$/.test(room)) throw new HandshakeFault();
  return new TextEncoder().encode('run-pendant v2 ' + mode + room);
}

const steps = {
  pair: [[1,91,8], [2,204,40], [3,131,32]],
  session: [[17,91,8], [18,107,24]],
} as const;

function validate(id: number, data: Bytes, kind: number, offered: number) {
  if (id === 3) return offered;
  const features = new DataView(data.buffer, data.byteOffset).getUint32(4, true);
  if (data[0] !== 2 || data[3] !== 0) throw new HandshakeFault();
  if (id === 1 || id === 17) {
    if (data[1] !== 2 || data[2] !== (id === 1 ? 0 : kind)) throw new HandshakeFault();
    return features;
  }
  checkSelection(id, data, kind, features & ~offered);
  return offered;
}

function checkSelection(id: number, data: Bytes, kind: number, extra: number) {
  const selectedKind = id === 2 ? data[1] : kind;
  const features = new DataView(data.buffer,data.byteOffset).getUint32(4,true);
  if (data[2] !== 0 || (id === 18 && data[1] !== 0)) throw new HandshakeFault();
  if (!selectedKind || selectedKind > 3 || extra || (features & ~37)) throw new HandshakeFault();
  if (selectedKind === 1 && features !== 0) throw new HandshakeFault();
}

// The caller supplies its locally computed room and consumes the PSK once.
async function initialize(options: Options) {
  const pair = options.mode === 'pair';
  const initiator = options.pc === pair;
  const state = new Symmetric(pair);
  const local = options.local;
  const ephemeral = await generate();
  const remote = options.mode === 'session' ? options.remote.slice() : new Uint8Array();
  const kind = options.mode === 'session' ? options.kind : 0;
  await state.hash(prologue(options.mode, options.room));
  if (options.mode === 'pair') {
    if (options.psk.length !== 32) throw new HandshakeFault();
    try { await state.mix(options.psk, true); } finally { options.psk.fill(0); }
  } else {
    if (![1,2,3].includes(kind)) throw new HandshakeFault();
    await state.hash(initiator ? local.pub : remote);
    await state.hash(initiator ? remote : local.pub);
  }

  return { pair, initiator, state, local, ephemeral, remote, kind };
}

export async function start(options: Options) {
  const { pair, initiator, state, local, ephemeral, remote: known, kind } =
    await initialize(options).catch(()=>{throw new HandshakeFault();});
  let remote = known;
  let peerE = new Uint8Array();
  async function dh(own: Local, point: Bytes) {
    const z = await agree(own.key, point);
    try { await state.mix(z); } finally { z.fill(0); }
  }

  async function tokens(id: number, write: boolean, input: Bytes) {
    const prefix: number[] = [2,id];
    if (id !== 3) {
      const e = write ? ephemeral.pub : input.slice(2,67);
      if (!write) peerE = e;
      prefix.push(...e);
      await state.hash(e);
      if (pair) await state.mix(e);
    }
    if (id === 2 || id === 18) await dh(ephemeral, peerE);
    if (id === 2 || id === 3) {
      const at = prefix.length;
      const s = await state.crypt(write, write ? local.pub : input.slice(at,at+81));
      if (!write) remote = s;
      prefix.push(...(write ? s : input.slice(at,at+81)));
    }
    await exchanges(id,write);
    return prefix;
  }

  async function exchanges(id: number, write: boolean) {
    if (id === 17) {
      await dh(write ? ephemeral : local, write ? remote : peerE);
      await dh(local,remote);
    }
    if (id === 2 || id === 3 || id === 18) {
      const ownStatic = id === 18 ? !write : write;
      await dh(ownStatic ? local : ephemeral, ownStatic ? peerE : remote);
    }
  }

  return handshake(options.mode, initiator, state, { tokens, kind, model:options.mode==='pair' && !!options.computerApproved, remote: () => remote });
}

type Steps = {
  model:boolean;
  tokens(id: number, write: boolean, input: Bytes): Promise<number[]>;
  kind: number;
  remote(): Bytes;
};

// The local second flight may append an encrypted model. Never exceed
// the room's frame ceiling, even if the model itself will be ignored.
function checkLength(step:readonly [number,number,number],write:boolean,actual:number,model:boolean){
  const [id,frame,payload]=step;
  const expected=write?payload:frame;
  if(actual===expected) return;
  if(!model || id!==2 || actual<expected || frame+(actual-expected)>2048) throw new HandshakeFault();
}

function handshake(mode: Mode, initiator: boolean, state: Symmetric, stepsForPeer: Steps) {
  let index = 0;
  let offered = 0;
  const pattern = steps[mode];
  const { tokens, kind } = stepsForPeer;
  // A rejected overlapping call also invalidates work suspended in Web Crypto.
  let closed = false;
  function close() {
    closed = true;
    state.clear();
  }
  async function advance(write: boolean, bytes: Bytes) {
    const current = index;
    const step = pattern[current];
    try {
      if (closed || !step || write !== (initiator === (current % 2 === 0))) throw new HandshakeFault();
      index = -1;
      const [id]=step;
      checkLength(step,write,bytes.length,stepsForPeer.model);
      const input = bytes.slice();
      if (!write && (input[0] !== 2 || input[1] !== id)) throw new HandshakeFault();
      const prefix = await tokens(id,write,input);
      const data = await state.crypt(write,write ? input : input.slice(prefix.length));
      if (closed) throw new HandshakeFault();
      offered = validate(id,write ? input : data,kind,offered);
      index = current + 1;
      return write ? new Uint8Array([...prefix,...data]) : data;
    } catch {
      const fault = closed ? new HandshakeFault('Closed') : new HandshakeFault();
      close();
      throw fault;
    }
  }
  return {
    write: (data: Bytes) => advance(true,data),
    read: (data: Bytes) => advance(false,data),
    async finish() {
      try {
        if (closed || index !== pattern.length) throw new HandshakeFault();
        index = -1;
        const { h, k1, k2 } = await state.split();
        if (closed) {
          k1.fill(0);
          k2.fill(0);
          throw new HandshakeFault();
        }
        return { h, sendKey: initiator ? k1 : k2, receiveKey: initiator ? k2 : k1, remote: stepsForPeer.remote() };
      } catch {
        throw closed ? new HandshakeFault('Closed') : new HandshakeFault();
      } finally { close(); }
    },
  };
}
