import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decode, encode } from '../src/index.ts';

type Case = { from: string; hex: string; value: object | null };
const url = new URL('./fixtures/pendant-v2.json', import.meta.url);
const { valid } = JSON.parse(readFileSync(url, 'utf8')) as { valid: Case[] };

// Hand-written, independent of the generator's examples and arithmetic.
function* signals(): Generator<Case> {
  for (const [from, id, prefix] of [['phone', 37, '0225'], ['pc', 84, '0254']] as const) {
    const negotiation = 65535;
    const header = prefix + 'ffff';
    yield { from, hex: header + '0300010002' + '7e'.repeat(512),
      value: { id, negotiation, kind: 3, part: 0, parts: 1, length: 512, text: '~'.repeat(512) } };
    yield { from, hex: header + '0103040807' + '0d0a'.repeat(900), value: null };
    const kind = id === 37 ? 2 : 1;
    yield { from, hex: header + '0' + kind + '02030807' + '0d0a'.repeat(900),
      value: { id, negotiation, kind, part: 2, parts: 3, length: 1800, text: '\r\n'.repeat(900) } };
    for (const suffix of ['0300010102' + '20'.repeat(513), '0103040907' + '20'.repeat(1801),
      '03000101000a', '03000101000d', '030002010020', '010101010020', '010001010009',
      '01000101007f', '0100010200c3a9']) yield { from, hex: header + suffix, value: null };
  }
}

export function* pinned(): Generator<Case> {
  yield* signals();
  yield { from: 'phone', hex: '020401000000010000000002000000', value: { id: 4, opId: 1, action: 1, target: 0, machine: 2 } };
  yield { from: 'phone', hex: '0206ffffffff', value: { id: 6, cmdId: 4294967295 } };
  yield { from: 'phone', hex: '02110100000004', value: { id: 17, armId: 1, reason: 4 } };
  yield { from: 'pc', hex: '0242010000000602', value: { id: 66, opId: 1, phase: 6, applied: 2 } };
  yield { from: 'pc', hex: '024301000000061800', value: { id: 67, cmdId: 1, result: 6, reason: 24 } };
  yield { from: 'pc', hex: '024101000000' + '00'.repeat(48), value: { id: 65, seq: 1, probe: 0, revision: 0,
    machine: 0, state: 0, trust: 0, posAge: 0, links: 0, gate: 0, valid: 0, x: 0, y: 0, z: 0, feed: 0,
    override: 0, jobRun: 0, progress: 0, gesture: 0, outputs: 0, homed: 0 } };
  for (const hex of ['020401000000010100000002000000', '020401000000030000000002000000',
    '02110000000001', '020600000000', '022501000100010000', '02250100040001010061']) {
    yield { from: 'phone', hex, value: null };
  }
  for (const hex of ['02410100000001' + '00'.repeat(47), '0242010000000700', '024301000000061900',
    '025201000000', '025401000200010000']) yield { from: 'pc', hex, value: null };
  const echo = { tickSeq: 1, challenge: [0, 1], machine: 2 };
  const token = '01000000' + '0000000001000000' + '02000000';
  const gesture = 'ffff' + token + '03000000';
  yield { from: 'phone', hex: '0202' + gesture + '0ae8030000',
    value: { id: 2, probe: 65535, ...echo, gesture: 3, dir: 10, feed: 1000 } };
  yield { from: 'phone', hex: '0203' + gesture + 'ffffffff0203',
    value: { id: 3, probe: 65535, ...echo, gesture: 3, count: 4294967295, axis: 2, step: 3 } };
  yield { from: 'phone', hex: '020501000000' + token + '019600',
    value: { id: 5, seq: 1, ...echo, which: 1, percent: 150 } };
  yield { from: 'phone', hex: '021001000000' + token + '02000000',
    value: { id: 16, cmdId: 1, ...echo, grantGen: 2 } };
  yield { from: 'phone', hex: '021201000000' + token + '01708e0100404b4c00',
    value: { id: 18, cmdId: 1, ...echo, dir: 1, distance: 102000, feed: 5000000 } };
  yield { from: 'pc', hex: '024501000000ffffffff', value: { id: 69, gesture: 1, dropped: 4294967295 } };
  yield { from: 'pc', hex: '0246010000000c0000000000', value: { id: 70, seq: 1, code: 12, arg: 0 } };
  const machine='02470100000002000000070701000060ea'+'ffffffff01000000'.repeat(3);
  for(const [spindle,spindleControl,coolant] of [[0,0,128],[1,0,0],[2,7,7],[3,1,4],[4,3,1]] as const){
    const fields=Buffer.from([spindle,spindleControl,coolant]).toString('hex');
    yield {from:'pc',hex:machine+fields+'0200c3a9',
      value:{id:71,seq:1,machine:2,axes:7,limitsKnown:7,units:1,lagMs:0,staleMs:60000,
        minX:-1,maxX:1,minY:-1,maxY:1,minZ:-1,maxZ:1,spindle,spindleControl,coolant,length:2,name:'é'}};
  }
  for(const bad of ['000100','010100','020200','020800','020181','020108','050000']){
    yield {from:'pc',hex:machine+bad+'0000',value:null};
  }
  for (const hex of ['0202' + gesture + '0be8030000', '0203' + gesture + 'ffffffff0303',
    '020501000000' + token + '019700', '021201000000' + token + '01718e0100404b4c00']) {
    yield { from: 'phone', hex, value: null };
  }
  for (const bits of ['0807', '0708']) {
    yield { from: 'pc', hex: '02470100000002000000' + bits + '01000060ea' + '00'.repeat(29), value: null };
  }
  yield { from: 'phone', hex: '022101', value: { id: 33, answer: 1 } };
  yield { from: 'pc', hex: '025002', value: { id: 80, answer: 2 } };
  yield { from: 'pc', hex: '02513000' + 'f09f9880'.repeat(12), value: { id: 81, length: 48, pcName: '😀'.repeat(12) } };
  yield { from: 'pc', hex: '02513100' + '61'.repeat(49), value: null };
  yield { from: 'pc', hex: '026101000000ffff6c07' + 'ff'.repeat(1900), value: null };
  for (const hex of ['025000', '025003', '02500100', '022101', '02510000', '02514100' + '61'.repeat(65),
    '02510200c080', '02510300eda080', '02510300efbbbf', '02510200c29f', '025101000a', '02510100c3',
    '02610100000000006d07' + 'ff'.repeat(1901), '02610100000000000000']) {
    yield { from: 'pc', hex, value: null };
  }
  for (const n of [31, 33]) yield { from: 'phone', hex: '0220' + '00'.repeat(n), value: null };
}

function random(seed: number) {
  let state = seed >>> 0;
  return (max: number) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * max);
  };
}

function sample(next: (max: number) => number, i: number) {
  const example = valid[next(valid.length)];
  assert(example, 'missing examples');
  const bytes = Buffer.from(example.hex, 'hex');
  if (i % 4 === 0) {
    return Buffer.from(Array.from({ length: next(96) }, () => next(256)));
  }
  if (i % 4 === 1) {
    for (let j = 2; j < bytes.length; j++) bytes[j] = next(256);
  } else if (i % 4 === 2) {
    const at = next(bytes.length);
    bytes[at] = bytes.readUInt8(at) ^ (1 << next(8));
  } else return Buffer.from([2, 81, 2, 0, next(256), next(256)]);
  return bytes;
}

export function* cases(seed: number, count: number): Generator<Case> {
  const next = random(seed);
  for (let i = 0; i < count; i++) {
    const bytes = sample(next, i);
    const from = i % 4 === 3 || next(2) ? 'pc' : 'phone';
    const value = decode(from, bytes, 7);
    if (value) {
      const copy = encode(from, value, 7);
      assert.deepEqual(copy, Uint8Array.from(bytes), `noncanonical seed=${seed} index=${i}`);
    }
    yield { from, hex: bytes.toString('hex'), value };
  }
}
