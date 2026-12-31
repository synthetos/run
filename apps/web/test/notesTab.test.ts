/**
 * The Notes tab (owner, 2026-11-09): one row per note with ⚠ or ℹ, a title and one sentence, its button, More and ×;
 * Needs you first, then Good to know; a hidden note leaves the list and the count. The work zero note says what the
 * difference means, never a dump of coordinates.
 */
import { describe, expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { notesTab } from '../src/workspace/dock/tabs/notesTab.tsx';
import { noteKey, publishNotes, resetNotes, visibleNotes } from '../src/workspace/notes/notes.ts';
import { dismiss, resetDismissed } from '../src/workspace/notes/Dismissable.tsx';
import { zeroDistance, zeroNote } from '../src/workspace/run/zeroNote.ts';
import type { DockContext } from '../src/workspace/dock/dockTab.ts';
import type { RunZeroCheck } from '../src/workspace/zeroPlan.ts';

const ctx = { parts: { state: { status: 'idle' }, actions: {} }, model: null, advanced: false } as unknown as DockContext;
const render = (): string => renderToString(h(notesTab.Pane, { ctx, active: true }));

describe('the Notes tab', () => {
  it('Needs you first, then Good to know; each row has its icon, title, sentence, More and ×', () => {
    resetNotes();
    resetDismissed();
    publishNotes('t', [
      { id: 'a', topic: 'x', title: 'File checked.', body: '29,717 lines, about 6 h 01 min.', detail: 'Checked with this board: the file’s 29,710 lines with commands.', tone: 'info' },
      { id: 'b', topic: 'x', title: 'Stay at the machine.', body: 'If this tab closes or sleeps…', tone: 'warn', safety: 'W5' },
    ]);
    const html = render();
    expect(html.indexOf('Needs you')).toBeLessThan(html.indexOf('Good to know'));
    expect(html).toMatch(/data-note="b" data-safety="W5"[^>]*><span class="note-icon"[^>]*>⚠</);
    expect(html).toMatch(/data-note="a"[^>]*><span class="note-icon"[^>]*>ℹ</);
    expect(html).toMatch(/data-action="note-more" aria-expanded="false"[^>]*>More</);
    expect(html).toMatch(/class="note-more" hidden[^>]*>Checked with this board/);
    expect((html.match(/data-action="note-dismiss"/g) ?? []).length).toBe(2);
    expect(notesTab.badge?.(ctx)).toBe(2);
  });

  it('a hidden note leaves the list and the count, for good', () => {
    dismiss(noteKey({ source: 't', id: 'b' }));
    expect(visibleNotes().map((n) => n.id)).toEqual(['a']);
    expect(notesTab.badge?.(ctx)).toBe(1);
    expect(render()).not.toContain('Stay at the machine.');
    resetNotes();
    resetDismissed();
  });
});

describe('the preview notes in the tab', () => {
  it('the Z note folds into the work zero note; the footprint notes are short with Place job', async () => {
    const { previewNotes } = await import('../src/preview/previewNotes.ts');
    const notes = previewNotes({ scene: { notes: ['Work zero Z is 18.4 mm below the planned zero (the stock top). The toolpath is drawn where it will cut.', 'The stock overhangs the fixture at this work zero.'] } } as never);
    expect(notes).toEqual([{ id: 'scene/The stock overhangs the fixture at this work zero.', topic: 'Preview', title: 'The stock overhangs the fixture at this work zero.', body: '', tone: 'warn', link: { kind: 'step', step: 'zero', label: 'Go to Zero' } }]);
  });
});

describe('the work zero note', () => {
  const base = { board: { x: 31, y: 0, z: 10 }, plan: { x: 160, y: 120, z: 37 }, planText: 'x', source: 'setup' as const };
  it('says how far, not the coordinates; Home when it can’t compare yet; matches say so', () => {
    const far = zeroNote({ ...base, state: 'differs', text: 'The board’s work zero (X 31.000 Y 0.000 Z 10.000 (machine)) …' } as RunZeroCheck, true, true);
    expect(far.body).toBe('Your work zero is 178 mm from where you planned it (Z 27.0 mm lower).');
    const flat = zeroNote({ ...base, board: { x: 31, y: 0, z: 37.2 }, state: 'differs', text: 'x' } as RunZeroCheck, true, true);
    expect(flat.body).toBe('Your work zero is 176 mm from where you planned it.');
    expect(far.body).not.toMatch(/X \d/);
    expect(far.detail).toContain('X 31.000');
    const unhomed = zeroNote({ ...base, state: 'differs', text: 'not comparable' } as RunZeroCheck, false, true);
    expect(unhomed).toMatchObject({ body: 'Can’t compare until the machine is homed.', link: { kind: 'action', action: 'show-home', label: 'Home' } });
    const noHoming = zeroNote({ ...base, state: 'differs', text: 'x' } as RunZeroCheck, false, false);
    expect(noHoming.body).toBe('Can’t compare until the machine position is set.');
    expect(noHoming.link).toBeUndefined();
    expect(zeroNote({ ...base, state: 'match', text: 'x' } as RunZeroCheck, true, true)).toMatchObject({ title: 'Work zero matches your plan.', tone: 'info' });
  });

  it('the Run list says the same distance, never 0 mm, and nothing without a plan', () => {
    const at = (x: number, z: number) => zeroDistance({ ...base, plan: { x: 0, y: 0, z: 18.35 }, board: { x, y: 0, z }, state: 'differs', text: 'x' } as RunZeroCheck);
    expect(at(1.5, 8.5)).toBe('10 mm from your plan (Z 9.9 mm lower).');
    expect(at(0.3, 18.35)).toBe('0.3 mm from your plan.');
    expect(zeroDistance({ ...base, plan: null, state: 'differs', text: 'x' } as unknown as RunZeroCheck)).toBeNull();
    expect(zeroDistance({ ...base, state: 'match', text: 'x' } as RunZeroCheck)).toBeNull();
  });

  it('a note with more than one button shows them side by side (tool-mismatch, 2026-11-10)', () => {
    resetNotes();
    resetDismissed();
    publishNotes('t', [{ id: 'two', topic: 'Tools', title: 'Two ways.', body: '', tone: 'warn', link: { kind: 'step', step: 'file', label: 'First' }, links: [{ kind: 'view', view: 'tools', label: 'Second' }] }]);
    expect(render()).toMatch(/<span class="note-actions"><button[^>]*data-action="note-link"[^>]*>First<\/button><button[^>]*data-action="note-link"[^>]*>Second<\/button><\/span>/);
  });
});

it('orders home, placement, general, tool and skipped-line notes with their actions', async () => {
  const { previewNotes } = await import('../src/preview/previewNotes.ts');
  const { UNTRUSTED_NOTE, STOCK_OFF_FIXTURE, Z_NOTE_START } = await import('../src/preview/livePlacement.ts');
  expect(previewNotes(null)).toEqual([]);
  const tool = { name: null, shape: null, number: null, note: 'Choose a tool.', missing: null };
  expect(previewNotes({ scene: null, tool })[0]?.title).toBe('The first tool is a placeholder.');
  const notes = previewNotes({
    scene: { notes: [UNTRUSTED_NOTE, Z_NOTE_START + '1', STOCK_OFF_FIXTURE, 'Check: first. Next.'] },
    tool: { ...tool, missing: 7 },
    carve: { status: { value: { below: null } }, uncarved: ['First cut', 'Last cut'] },
  } as never);
  expect(notes).toMatchObject([
    { title: 'Machine position not trusted.', detail: UNTRUSTED_NOTE, link: { action: 'show-home' } },
    { title: STOCK_OFF_FIXTURE, link: { step: 'zero' } },
    { title: 'Check.', body: 'First. Next.' },
    { title: 'T7 isn’t in your tool table.', link: { view: 'tools' } },
    { id: 'carve/0', body: 'First cut' },
    { id: 'carve/1', body: 'Last cut' },
  ]);
});

it('preserves a timestamp for implicit defaults and refreshes it for each changed note field', () => {
  const note = { id: 'tip', topic: 'Tools', title: 'Tool', body: 'Review' };
  const link = { kind: 'step', step: 'file', label: 'First' } as const;
  try {
    for (const change of [{ title: 'New' }, { body: '' }, { topic: 'Board' }, { link }, { links: [link] }, { tone: 'warn' }, { safety: 'Read first' }, { detail: 'More' }] as const) {
      resetNotes();
      publishNotes('test', [note], () => 1);
      publishNotes('test', [{ ...note, links: [], tone: 'info' }], () => 2);
      expect(visibleNotes()[0]?.at).toBe(1);
      publishNotes('test', [{ ...note, ...change }], () => 3);
      expect(visibleNotes()[0]?.at).toBe(3);
    }
  } finally {
    resetNotes();
  }
});

