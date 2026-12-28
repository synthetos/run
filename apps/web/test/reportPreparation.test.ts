import { expect, it } from 'vitest';
import { lineSpans } from '../src/gcode-worker/lines.ts';
import type { PreviewResult } from '../src/gcode-worker/pipeline.ts';
import { boardText, transcriptExcerpt } from '../src/report/collect.ts';
import { gcodeFacts, reportItems, type ItemsInput } from '../src/report/items.ts';
import { prepareFile, prepareReportWork, programInput } from '../src/report/preparation.ts';
import { makeZip } from '../src/report/zip.ts';
import { background } from '../src/report/background.ts';

it('downloads identical ZIP bytes without a worker factory', async () => {
  const date = new Date('2026-05-01T00:00:00Z');
  const entry = { name: 'report.md', data: 'Report text' };
  const zip = await background(null, { job: 'zip', entries: [entry], date });
  expect(new Uint8Array(await zip.arrayBuffer())).toEqual(makeZip([{ ...entry, date }]));
});

function source(text: string) {
  const bytes = Uint8Array.from(text, c => c.charCodeAt(0));
  return { name: 'SIM-EN-0001.nc', bytes, preview: { spans: lineSpans(bytes) } as PreviewResult };
}

it('redacts all three ID forms and keeps distant comments in the whole-file worker result', async () => {
  const file = source('G0 ; first board-777\n' + 'G0 X0\n'.repeat(100) + 'G0 ; last 2X4D54-KRT {"id":"device"}');
  const program = programInput(file, 51, 'whole', 'board-777');
  const result = await prepareReportWork({ job: 'file', program });
  if (!result || !('facts' in result)) throw Error('missing file result');
  expect(result.facts.comments).toEqual(['first 0X0000-XXX', 'last 0X0000-XXX {"id":"0X0000-XXX"}']);
  expect(result.facts.excerpt.text).not.toMatch(/first|last/);
  expect(await result.whole!.text()).toBe('G0 ; first 0X0000-XXX\n' + 'G0 X0\n'.repeat(100) + 'G0 ; last 0X0000-XXX {"id":"0X0000-XXX"}');
});

it('matches the original full scan including redaction, mixed endings and empty lines', () => {
  for (let n = 0; n < 130; n++) {
    const file = source(Array.from({ length: n }, (_, i) =>
      (i % 3 ? 'G1 X1 ; café SIM-EN-0001' : '') + ['\r', '\n', '\r\n', '\n\r'][i % 4]).join(''));
    for (const line of [null, -3, n >> 1, n + 1]) {
      for (const scope of ['excerpt', 'whole'] as const) {
        const prepared = prepareFile(programInput(file, line, scope, 'SIM-EN-0001'));
        expect(prepared.facts).toEqual(gcodeFacts(file, line, scope, ['SIM-EN-0001']));
      }
    }
  }
});

it('clones only the selected lines for a million-line preview', () => {
  const input = programInput(source('G1\n'.repeat(1_000_000)), 500_000, 'excerpt');
  expect(input.bytes.buffer.byteLength).toBe(51 * 3);
});

it.each(['excerpt', 'whole'] as const)('preserves %s report text and ZIP bytes', async gcodeScope => {
  const file = source('G1 X1 ; café\n'.repeat(120));
  const rows = Array.from({ length: 310 }, (_, t) => JSON.stringify({ t, dir: 'rx', hex: '4142' }));
  const input: ItemsInput = {
    environment: { version: '0', sha: '0'.repeat(40), channel: 'release', userAgent: 'Chrome', view: 'run', snapshot: null },
    snapshot: null, event: null, settings: {}, file, line: 66, gcodeScope, transcript: rows.join('\n'),
  };
  const old = reportItems(input);
  const items = reportItems({ ...input, transcript: null }, {
    ...prepareFile(programInput(file, 66, gcodeScope)), count: rows.length,
    tail: transcriptExcerpt(rows.slice(-200).join('\n')),
  });
  const date = new Date('2026-05-01T00:00:00Z');
  expect(items.map(i => i.text)).toEqual(old.map(i => i.text));
  const entries = items.flatMap(i => i.file ? [i.file] : []);
  const zip = await prepareReportWork({ job: 'zip', entries, date }) as Blob;
  const expected = makeZip(old.flatMap(i => i.file ? [{ name: i.file.name, data: i.file.data as string, date }] : []));
  expect(new Uint8Array(await zip.arrayBuffer())).toEqual(expected);
});

it('redacts a known nonstandard board ID in the stored whole file and transcript tail', async () => {
  const id = 'custom-board-71';
  const { whole } = prepareFile(programInput(source('G1 ; ' + id), null, 'whole', id));
  const zip = await prepareReportWork({ job: 'zip', entries: [{ name: 'file.nc', data: whole! }], date: new Date() }) as Blob;
  // Report ZIP entries are stored without compression.
  const stored = await zip.text();
  expect(stored).toContain('G1 ; 0X0000-XXX');
  expect(stored).not.toContain(id);
  const hex = Array.from(id, c => c.charCodeAt(0).toString(16)).join('');
  const jsonl = JSON.stringify({ t: 0, dir: 'rx', hex });
  const tail = await prepareReportWork({ job: 'tail', jsonl, id });
  expect(tail).toMatchObject({ lines: 1, text: '+0.000 ← 0X0000-XXX' });
});

it('keeps board facts in order, distinguishing an unidentified board from no board', () => {
  expect(boardText(null)).toBeNull();
  expect(boardText({ identity: null, classification: null })).toBeNull();
  expect(boardText({ identity: { id: '', fb: 0, hp: 0, hv: 0, fv: 0, fbs: 'build' }, classification: null })).toBe([
    'board id: not reported',
    'firmware build: fb 0.00; run has no pinned build for this dialect',
    'firmware version (fv): 0',
    'hardware platform (hp): 0',
    'hardware version (hv): 0',
    'build identity (fbs): build',
    'dialect: not identified',
    'approval: not classified',
  ].join('\n'));
});

it('distinguishes full approval from a read-only classification with no identity', () => {
  for (const mode of ['full', 'readOnly'] as const) {
    const classification = { mode, reason: 'en-approved', dialectId: 'tinyg-en', detail: '', upgradeOffer: false } as const;
    const result = boardText({ identity: null, classification });
    expect(result?.split('\n').slice(-2)).toEqual([
      'dialect: TinyG edge-next (tinyg-en)', `approval: ${mode === 'full' ? 'full' : 'read only'}, en-approved`,
    ]);
    expect(result).not.toContain('build identity');
  }
});
