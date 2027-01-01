import { classifyLine } from '@synthetos/protocol';
import { PHASE_2_RELEASE } from '@synthetos/safety';
import { expect, it } from 'vitest';
import { JOBS_RELEASE_NO_FI, writes } from './jobHarness.ts';
import { answers, connected, phoneBoard, motionLines, num, OK, realtimeNames } from './motionHarness.ts';
import { BUILD_450_02, PROBE_EEPROM } from './probeHarness.ts';
import { harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const press = { intent: 'jog', axes: { x: 1 }, distanceMm: null, feed: 1000, owner: 'workspace', holdId: 'a' } as const;

it('the press expires while waiting for the first speed read', () => {
  const d = connected();
  expect(d.intent(press).allowed).toBe(true);
  d.answer(answers(), token => token === 'x');
  expect(d.writing).toBe('x');
  d.written();
  d.at = 500;
  d.line('{"r":{"x":{"am":1,"fr":300}},"f":[3,0,10]}');
  expect(realtimeNames(d)).toContain('feedhold');
  expect(motionLines(d).some(line => line.includes('G91 G1'))).toBe(false);
});

it('a phone hold skips the page startup read and sends piece two on the first answer', () => {
  const d = phoneBoard();
  const owner = { pendantId: 'one', n: 4, gesture: 1 };
  expect(d.intent({ ...press, owner, feed: 300, until: 200 }).allowed).toBe(true);
  d.answer(answers({ x: '{"r":{"x":{"am":1,"fr":300}},"f":[3,0,10]}' }), () => motionLines(d).some(l => l.includes('G91 G1')));
  expect(d.writing).toBe('gc');
  d.written();
  d.line(OK);
  expect(d.writing).toBe('gc');
  expect(motionLines(d).slice(-2)).toEqual(Array(2).fill('G21 G91 G1 X0.25 F300'));
});

it('a page hold on 440 keeps the full poll after piece one', async () => {
  const h = harness('440', { device: { start: 'ready' }, session: {
    release: PHASE_2_RELEASE, manifest: { environment: 'staging', builds: [
      { channel: 'bench', dialect: 'tinyg-440', fb: 440.21, fbs: null, commit: 'e'.repeat(40), note: 'test' },
    ] },
  } });
  void h.session.connect(PORT);
  await h.run(3000);
  expect(h.session.request(press).allowed).toBe(true);
  await h.run(300);
  const lines = writes(h);
  const first = lines.findIndex(w => w.includes('G91 G1'));
  expect(first).toBeGreaterThan(-1);
  expect(lines[first + 1]).toContain('stat');
});

async function board(extraMs: number) {
  const fb = 450.08;
  const h = harness('en', {
    device: { start: 'ready', rxm: 0, build: { ...BUILD_450_02, fb }, eeprom: { ...PROBE_EEPROM, xfr: 300, jv: 3 } },
    session: { release: JOBS_RELEASE_NO_FI, manifest: { environment: 'staging', builds: [
      { channel: 'bench', dialect: 'tinyg-en', fb, fbs: null, commit: 'e'.repeat(40), note: 'test' }
    ] } },
    faults: { faults: [{ kind: 'latency', direction: 'toHost', fromMs: 3000, toMs: 6000, extraMs }] },
  });
  void h.session.connect(PORT);
  await h.run(3000);
  expect(h.session.request(press).allowed).toBe(true);
  for (let t = 0; t < 480 && h.device.snapshot().plannerAvailable === 32; t++) await h.run(1);
  expect(h.device.snapshot().plannerAvailable).toBe(31);
  return h;
}

it('450.08 at bench latency gets a successor before its 50 ms startup gate opens alone', async () => {
  const h = await board(10);
  await h.run(45);
  expect(h.device.snapshot().plannerAvailable).toBe(30);
  expect(h.device.snapshot().position[0]).toBeGreaterThan(0);
  const lines = writes(h);
  const first = lines.findIndex(w => w.includes('G91 G1'));
  expect(lines.slice(first, first + 3).map(w => w.trim())).toEqual([
    'G21 G91 G1 X0.75 F1000', '{"qr":null}', 'G21 G91 G1 X0.75 F1000',
  ]);
});

function atFirst(stage: 'before ack' | 'after ack' | 'qr outstanding') {
  const d = connected();
  expect(d.intent(press).allowed).toBe(true);
  d.answer(answers({ x: '{"r":{"x":{"am":1,"fr":300}},"f":[3,0,10]}' }), () => motionLines(d).some(l => l.includes('G91 G1')));
  expect(d.writing).toBe('gc');
  d.written();
  if (stage !== 'before ack') {
    d.line(OK);
    expect(d.writing).toBe('qr');
    if (stage === 'qr outstanding') d.written();
  }
  return d;
}

const firstOnly = (d: ReturnType<typeof connected>) => {
  expect(motionLines(d).filter(l => l.includes('G91 G1'))).toHaveLength(1);
};

for (const stage of ['before ack', 'after ack', 'qr outstanding'] as const) {
  // Escape is Pause at the session boundary. Blur releases the active press.
  it.each([
    ['release / blur', { intent: 'feedhold', release: true }],
    ['Pause / Escape', { intent: 'feedhold' }],
    ['Stop job', { intent: 'stopJob' }],
  ] as const)(`%s ${stage} sends ! immediately and cancels the successor`, (_, intent) => {
    const d = atFirst(stage);
    const mark = d.effects.length;
    expect(d.intent(intent).allowed).toBe(true);
    expect(realtimeNames(d, mark)).toEqual(['feedhold']);
    if (stage === 'before ack') {
      d.at += 15;
      const ordered = d.line(OK).filter(e => e.kind === 'writeLine' || e.kind === 'writeRealtime');
      expect(ordered).toMatchObject([
        { kind: 'writeRealtime', byte: 33, intent: intent.intent },
        { kind: 'writeLine', line: '{"stat":null}' },
      ]);
    }
    if (stage === 'after ack') d.written();
    if (stage !== 'before ack') d.line(num('qr', 31));
    expect(d.state.motion?.confirmed).toBe(0);
    expect(d.writing).toBe('stat');
    d.answer(answers({ stat: num('stat', 6), hold: num('hold', 6) }), () => d.realtime().includes(37));
    const expected = stage === 'before ack' ? ['feedhold', 'feedhold', 'flush'] : ['feedhold', 'flush'];
    expect(realtimeNames(d, mark)).toEqual(expected);
    d.answer(answers());
    expect(realtimeNames(d, mark)).toEqual(expected);
    firstOnly(d);
  });

  it(`a board error ${stage} prevents the next piece even after a late reply`, () => {
    const d = atFirst(stage);
    d.line('{"er":{"fb":450.08,"st":13,"msg":"refused"}}');
    expect(d.state.overlays).toContain('FAULT');
    if (stage === 'after ack') d.written();
    d.line(stage === 'before ack' ? OK : num('qr', 31));
    firstOnly(d);
  });

  it(`a pushed alarm ${stage} ends the jog`, () => {
    const d = atFirst(stage);
    d.line('{"sr":{"stat":2}}');
    if (stage === 'before ack') d.line(OK);
    if (stage === 'after ack') d.written();
    if (stage !== 'before ack') d.line(num('qr', 31));
    expect(d.state.base).toBe('ALARM');
    firstOnly(d);
  });
}

it.each([100, 204])('a refusal of piece one (status %i) cancels the short read and holds', status => {
  const d = atFirst('before ack');
  d.line(`{"r":{},"f":[3,${status},10]}`);
  expect(d.realtime()).toContain(33);
  expect(d.writing).toBe('stat');
  firstOnly(d);
});

it.each(['{"r":{},"f":[3,100,10]}', num('qr', 28), num('qr', 32)])('a refused or unexpected capacity %s requires a full poll', reply => {
  const d = atFirst('qr outstanding');
  d.line(reply);
  expect(d.writing).toBe('stat');
  firstOnly(d);
});

it('a missing capacity answer cannot feed', () => {
  const d = atFirst('qr outstanding');
  d.at = 500;
  d.fire('motion');
  expect(d.realtime()).toContain(33);
  d.fire('answer');
  firstOnly(d);
});

it('at 60 ms the first block may have started alone, without a catch-up burst', async () => {
  const h = await board(26);
  await h.run(45);
  expect(h.device.snapshot().position[0]).toBe(0);
  expect(h.device.snapshot().plannerAvailable).toBe(31);
  await h.run(14);
  expect(h.device.snapshot().position[0]).toBeGreaterThan(0);
  for (let i = 0; i < 50; i++) {
    await h.run(20);
    expect(h.device.snapshot().plannerAvailable).toBeGreaterThanOrEqual(28);
    if (i % 5 === 0) expect(h.session.request({ intent: 'jog', renew: true, owner: 'workspace', holdId: 'a' }).allowed).toBe(true);
  }
});

it('at 60 ms a valid answer feeds one piece, then a full poll before piece three', () => {
  const d = atFirst('qr outstanding');
  d.at = 60;
  d.line(num('qr', 31));
  expect(d.writing).toBe('gc');
  d.written();
  d.line(OK);
  expect(d.answer(answers({ qr: num('qr', 30) }), token => token === 'gc')).toEqual(['stat', 'hold', 'vel', 'qr']);
  expect(d.writing).toBe('gc');
});

it('the hold deadline wins over capacity even when its timer has not run', () => {
  const d = atFirst('qr outstanding');
  d.at = 500;
  d.line(num('qr', 31));
  expect(d.realtime()).toContain(33);
  firstOnly(d);
});

it('two Escape requests before acknowledgement add one repeat, without waiting for a timer', () => {
  const d = atFirst('before ack');
  d.intent({ intent: 'feedhold' });
  d.intent({ intent: 'feedhold' });
  const mark = d.effects.length;
  d.line(OK);
  expect(realtimeNames(d, mark)).toEqual(['feedhold']);
  firstOnly(d);
});

it('a refused piece does not repeat the stop already sent', () => {
  const d = atFirst('before ack');
  d.intent({ intent: 'stopJob' });
  const mark = d.effects.length;
  d.line('{"r":{},"f":[3,204,10]}');
  expect(realtimeNames(d, mark)).toEqual([]);
});

it('does not reassert a stop for a different jog, or in the flush phase', () => {
  for (const phase of ['hold', 'flush'] as const) {
    const d = atFirst('before ack');
    d.intent({ intent: 'feedhold' });
    const other = atFirst('before ack');
    other.intent({ intent: 'feedhold' });
    d.state = { ...d.state, motion: { ...(phase === 'hold' ? other : d).state.motion!, phase } };
    const mark = d.effects.length;
    d.line(OK);
    expect(realtimeNames(d, mark)).toEqual([]);
  }
});

it('ignores an earlier epoch, then reasserts only on the current matching answer', () => {
  const d = atFirst('before ack');
  d.intent({ intent: 'feedhold' });
  const mark = d.effects.length;
  const state = d.state;
  d.feed({ type: 'inbound', epoch: state.epoch - 1, at: d.at, event: classifyLine(OK) });
  expect(realtimeNames(d, mark)).toEqual([]);
  d.line(OK);
  expect(realtimeNames(d, mark)).toEqual(['feedhold']);
});

it('a lost acknowledgement leaves the existing hold deadline in force', () => {
  const d = atFirst('before ack');
  d.intent({ intent: 'feedhold' });
  const deadline = d.state.motion!.deadline!;
  const mark = d.effects.length;
  d.at = 25;
  d.fire('motion');
  expect(realtimeNames(d, mark)).toEqual([]);
  d.at = deadline + 1;
  d.fire('motion');
  expect(d.state.fault?.cause).toBe('stopNotConfirmed');
});
