import { expect, it } from 'vitest';
import { Receiver } from '../src/receiver.ts';
import { header } from '../src/frames.ts';
import { pack } from '../src/packing.ts';
import fixtures from './fixtures/pendant-v2.json' with { type: 'json' };
import { DisarmModel } from './disarmModel.ts';

const phoneIds = fixtures.valid.filter(v => v.from === 'phone').map(v => v.value.id);
const row = (id: number) => fixtures.valid.find(v => v.value.id === id)?.value;
const pc = { from: 'pc', channel: 'rt', features: 5, axes: 7 } as const;

function session() {
  const model = new DisarmModel();
  let data = new Uint8Array();
  let counter = 0;
  const rx = new Receiver(async () => data, {
    deliver(records) {
      for (const r of records) {
        if (r.id === 65) model.status(Number(r.seq), Number(r.gate));
      }
    },
    end() { model.end(); },
  });
  async function report(seq: number, machine: number, gate: number) {
    const status = { ...row(65), machine, seq, gate };
    const bytes = pack(pc, counter ? [status] : [{ ...row(71), machine }, status]);
    if (!bytes) throw new Error('invalid fixture');
    data = bytes;
    const packet = new Uint8Array(data.length + 26);
    const prefix=header(counter++);
    if(typeof prefix==='string')throw new Error(prefix);
    packet.set(prefix);
    await rx.receive(pc, 1, packet);
  }
  return { model, rx, report };
}

it.each([0,1])('Q9/Q10 only a passing newer gate %i releases disarming', async gate => {
  const {model,rx,report} = session();
  await report(10,1,2);
  model.begin(0);
  await report(11,2,gate);
  expect(rx.waiting).toBe(true);
  expect(model.disarming).toBe(true);
  expect(model.lastSeq).toBe(10);
  await report(10,1,gate);
  expect(model.disarming).toBe(true);
  await report(12,1,2);
  expect(model.disarming).toBe(true);
  await report(13,1,gate);
  expect(model.disarming).toBe(false);
  expect(rx.waiting).toBe(false);
  expect(model.allowed(6)).toBe(true);
  expect(model.slot(500)).toBeUndefined();
});

it('Q9 ending a session while a query is pending never releases the query', async () => {
  const { model, rx, report } = session();
  await report(10,1,2);
  model.begin(0);
  expect(model.allowed(6)).toBe(false);
  rx.close();
  expect(model.disarming).toBe(false);
  expect(model.slot(100)).toBeUndefined();
  expect(model.allowed(6)).toBe(false);
  expect(rx.waiting).toBe(true);
});

it.each([false,true])('Q9 lost Disarms bound the last authenticated arrival, repeating Stop=%s', stop => {
  const model = new DisarmModel();
  model.begin(0);
  let lastArrival = 0;
  const sent: number[] = [];
  for (let ms = 0; ms <= 8000; ms += 100) {
    if (stop && ms === 100) model.stop(ms);
    const id = model.slot(ms);
    if (id !== undefined) sent.push(id);
    if (id === 4) lastArrival = ms; // Every Disarm lost.
    expect(phoneIds.filter(n => model.allowed(n))).toEqual([4,17,36]);
  }
  expect(sent[0]).toBe(17);
  if (stop) {
    expect(sent.length).toBe(51);
    expect(sent.slice(10)).toEqual(Array.from({ length: 41 }, (_,i) => i % 2 ? 4 : 17));
  } else expect(sent).toEqual(Array<number>(11).fill(17));
  expect(lastArrival + 2000).toBeLessThanOrEqual(stop ? 7100 : 3000);
  expect(model.disarming).toBe(true);
  model.end();
  expect(model.disarming).toBe(false);
  expect(phoneIds.filter(n => model.allowed(n))).toEqual([]);
});
