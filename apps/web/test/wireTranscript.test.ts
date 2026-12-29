import { expect, it } from 'vitest';
import { wireLines } from '../src/machine-ui/WireTranscript.tsx';

function row(t: number, text: string, dir = 'rx') {
  return JSON.stringify({ t, dir, hex: Array.from(new TextEncoder().encode(text), c => c.toString(16).padStart(2, '0')).join('') });
}

it('joins replies around a poll, splits coalesced lines and shows the last fragment', () => {
  const error = '{"r":{},"msg":"Homing error - Z axis","f":[3,240,11]}';
  const rows = [row(1, error.slice(0, 24)), row(2, '{stat:null}\n', 'tx'), row(3, error.slice(24) + '\r'), row(4, '\nreply\nhb\npartial')];
  expect(wireLines(rows.join('\n'))).toEqual([
    { t: 2, dir: 'tx', text: '{stat:null}' }, { t: 3, dir: 'rx', text: error },
    { t: 4, dir: 'rx', text: 'reply' }, { t: 4, dir: 'rx', text: 'hb' }, { t: 4, dir: 'rx', text: 'partial' },
  ]);
});

it('discards fragments across damage or truncation but keeps realtime bytes visible', () => {
  const rows = [row(0, 'before'), 'bad', row(1, 'tail\nok\n'), row(2, '\x05', 'tx')];
  expect(wireLines(rows.join('\n')).map(l => l.text)).toEqual(['ok', '\\x05']);
  expect(wireLines([...Array<string>(400).fill(row(0, 'x')), row(1, 'tail\nok\n')].join('\n')).map(l => l.text)).toEqual(['ok']);
});

it('keeps flow control bytes separate from the next reply', () => {
  expect(wireLines([row(1, '\x13'), row(2, 'ok\n\x11ready\n')].join('\n')).map(l => l.text))
    .toEqual(['\\x13', 'ok', '\\x11', 'ready']);
});
