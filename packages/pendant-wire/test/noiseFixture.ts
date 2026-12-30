// Test vectors only. Independent of Run's Web Crypto and Dart adapters.
// Print with node --input-type=module -e "import {noiseFixture} from './noiseFixture.ts'; console.log(JSON.stringify(noiseFixture(),null,2))"
import { createECDH, createHash, createCipheriv, hkdfSync, type ECDH } from 'node:crypto';

const cat = (...a: Buffer[]) => Buffer.concat(a);
const hash = (...x: Buffer[]) => createHash('sha256').update(cat(...x)).digest();
const seq = (offset: number, length = 32) => Buffer.from(Array.from({length}, (_,i) => offset+i));
const hex = (x: Buffer) => x.toString('hex');
function fixed(scalar: number) {
  const e = createECDH('prime256v1');
  e.setPrivateKey(Buffer.from([scalar]));
  return e;
}
const pc = fixed(1);
const phone = fixed(2);
const pcE = fixed(3);
const phoneE = fixed(4);

function transcript(pair: boolean) {
  const name = 'Noise_' + (pair ? 'XXpsk0' : 'KK') + '_P256_AESGCM_SHA256';
  const ck = Buffer.alloc(32);
  ck.write(name);
  const pro = Buffer.from(pair ? 'run-pendant v2 pairQ8MOOTHclaSJzVCNbJvKwg' :
    'run-pendant v2 sessionkw0E5wYV19ByfY7FSyHuaw');
  let h = hash(ck,pro);
  let k: Buffer;
  let n = 0;
  const mix = (x: Buffer) => { h = hash(h,x); };
  function key(x: Buffer, psk = false) {
    n = 0;
    const v = Buffer.from(hkdfSync('sha256',x,ck,Buffer.alloc(0),psk ? 96 : 64));
    ck.set(v.subarray(0,32));
    if (psk) mix(v.subarray(32,64));
    k = v.subarray(-32);
  }
  const dh = (a: ECDH,b: ECDH) => key(a.computeSecret(b.getPublicKey()));
  function enc(x: Buffer) {
    const iv = Buffer.alloc(12);
    iv.writeUInt32BE(n++,8);
    const g = createCipheriv('aes-256-gcm',k,iv);
    g.setAAD(h);
    const y = cat(g.update(x),g.final(),g.getAuthTag());
    mix(y);
    return y;
  }
  const payload: string[] = [];
  const wire: string[] = [];
  function record(id: number,x: Buffer,...parts: Buffer[]) {
    payload.push(hex(x));
    wire.push(hex(cat(Buffer.from([2,id]),...parts,enc(x))));
  }
  const a = pcE.getPublicKey();
  const b = phoneE.getPublicKey();
  if (pair) {
    key(seq(0),true);
    mix(a);
    key(a);
    const offer = Buffer.from('0202000005000000','hex');
    record(1,offer,a);
    mix(b);
    key(b);
    dh(pcE,phoneE);
    const responder = enc(phone.getPublicKey());
    dh(pcE,phone);
    record(2,cat(offer,hash(Buffer.from('run-pendant v2 sas commit'),seq(32))),b,responder);
    const initiator = enc(pc.getPublicKey());
    dh(pc,phoneE);
    record(3,seq(64),initiator);
  } else {
    mix(phone.getPublicKey());
    mix(pc.getPublicKey());
    mix(b);
    dh(phoneE,pc);
    dh(phone,pc);
    record(17,Buffer.from('0202020005000000','hex'),b);
    mix(a);
    dh(phoneE,pcE);
    dh(phone,pcE);
    record(18,cat(Buffer.from('0200000005000000','hex'),seq(0,16)),a);
  }
  const split = Buffer.from(hkdfSync('sha256',Buffer.alloc(0),ck,Buffer.alloc(0),64));
  return { prologue: hex(pro), payload, wire, h: hex(h), k1: hex(split.subarray(0,32)), k2: hex(split.subarray(32)) };
}

export function noiseFixture() {
  return {
    source: 'Node crypto, independent of both adapters. Scalars 1,2,3,4 for PC static, pendant static, PC ephemeral, pendant ephemeral. PSK 00..1f. Features u32le. Noise rev 34 with Run P-256.',
    keys: [pc,phone,pcE,phoneE].map(e => hex(e.getPublicKey())),
    pair: transcript(true),
    session: transcript(false),
  };
}
