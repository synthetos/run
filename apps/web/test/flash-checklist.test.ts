import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { c6Boxes } from '@synthetos/safety';
import { ConfirmSettings } from '../src/firmware/ConfirmSettings.tsx';
import { ConfirmFlash } from '../src/firmware/FlashViews.tsx';

it('restarts the checklist for a new custom filename or new contents under the same name', () => {
  const key = (name: string, sha256: string) => {
    const card = ConfirmFlash({ view: { message: null }, target: { kind: 'custom', name, sha256, text: '' }, onCancel: () => {}, onConfirm: () => {} });
    return card.key;
  };
  expect(key('a.hex', 'one')).not.toEqual(key('b.hex', 'one'));
  expect(key('a.hex', 'one')).not.toEqual(key('a.hex', 'two'));
});

it('numbers the final mains checkbox without changing the registered C6 text', () => {
  const boxes = c6Boxes().boxes;
  const rendered = renderToString(h(ConfirmFlash, {
    view: { message: null }, target: { kind: 'backup', id: 'test', fb: 450.02, sha256: 'a'.repeat(64) },
    onCancel: () => {}, onConfirm: () => {},
  }));
  const labels = [...rendered.matchAll(/<label>(.*?)<\/label>/g)].map(m => m[1]!.replace(/<[^>]*>/g, '').trim());
  expect(labels).toHaveLength(boxes.length);
  for (const [i, label] of labels.entries()) expect(label).toMatch(new RegExp(`^${i + 1}\\. `));
  expect(labels.at(-1)).toBe(`8. ${boxes.at(-1)}`);
  expect(boxes.at(-1)).toBe('Spindle and VFD mains are switched off and will stay off until my settings are restored and confirmed');
});

it('omits E-stop advice only on the open updater, retaining danger notes and mains checks', () => {
  const props = { view: { message: null }, target: { kind: 'backup' as const, id: 'test', fb: 450.02, sha256: 'a'.repeat(64) }, onCancel: () => {}, onConfirm: () => {} };
  const workspace = renderToString(h(ConfirmFlash, props));
  const update = renderToString(h(ConfirmFlash, { ...props, openUpdate: true }));
  expect(workspace).toContain('E-stop');
  expect(update).not.toContain('E-stop');
  expect(update).toContain('5. The tool is clear of the work.');
  expect(update).toContain('data-safety="W11"');
  expect(update).toContain('data-safety="W28"');
  expect(update).toContain('Spindle and VFD mains are switched off');
  expect(update).toContain('Spindle, VFD, laser and coolant mains power are switched off');
});
it('names each setting in plain words in the first lines, and keeps the tick and the typed word', () => {
  const risk = { category: 'other' as const, highRisk: true, consequence: 'The axis may stall.', afterWrite: null };
  const changes = [{ key: 'xvm', label: 'X velocity maximum', from: 100, to: 200, words: '100 → 200 mm/min', risk }];
  const html = renderToString(h(ConfirmSettings, { changes, boardId: 'board', blocked: false, onCancel: () => {}, onConfirm: () => {} }));
  const first = /<p data-c5[^>]*>(.*?)<\/p>/s.exec(html)![1]!;
  expect(first).toContain('X velocity maximum 100 → 200 mm/min');
  expect(first).not.toContain('xvm');
  expect(html).toContain('aria-label="I understand: X velocity maximum"');
  expect(html).toContain('aria-label="Type WRITE"');
});
it('keeps workspace restore advice unchanged while the open updater omits E-stop advice', () => {
  const props = { changes: [{ key: 'xvm', label: 'Velocity', from: 100, to: 200, words: '100 to 200', risk: { category: 'other' as const, highRisk: false, consequence: null, afterWrite: null } }], boardId: 'board', blocked: false, onCancel: () => {}, onConfirm: () => {} };
  expect(renderToString(h(ConfirmSettings, props))).toContain('Keep your hand near the E-stop.');
  const update = renderToString(h(ConfirmSettings, { ...props, restoreOnly: true }));
  expect(update).not.toContain('E-stop');
  expect(update).toContain('reads each back. It stops at the first problem.');
});
