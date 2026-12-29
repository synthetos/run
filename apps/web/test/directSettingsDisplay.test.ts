import { expect, it, vi } from 'vitest';
import { settingsDefsFor } from '@synthetos/schema';
import type { LiveView } from '../src/workspace/model.ts';
import { reviewApplies } from '../src/workspace/reviewExits.ts';
import { ApplyProgress } from '../src/workspace/settings/ApplyProgress.tsx';
import { SettingsTable } from '../src/workspace/settings/allSettingsTable.tsx';
import { SettingControl } from '../src/workspace/settings/SettingControl.tsx';
import { boardView } from './boardViews.ts';
import { all, byAttr, one, root, rootUntil, text } from './tree.ts';

function drift(accepted: boolean): LiveView {
  const view = boardView();
  const message = view.message!;
  return {
    ...view,
    message: { ...message, snapshot: { ...message.snapshot, overlays: ['NEEDS_REVIEW'] } },
    readout: {
      ...view.readout,
      phase: {
        kind: 'drift', accepted, hash: 'a'.repeat(64),
        reference: { deviceHash: 'b'.repeat(64), settings: {}, at: '2026-10-01' },
        result: { drift: true, reasons: ['hash'], diffs: [] },
      },
    },
  };
}

it('offers review only for unresolved differences on a connected board with the review overlay', () => {
  const pending = drift(false);
  expect(reviewApplies(pending)).toBe(true);
  expect(reviewApplies(drift(true))).toBe(false);
  expect(reviewApplies({ ...pending, message: boardView().message })).toBe(false);
  expect(reviewApplies({ ...pending, message: null })).toBe(false);
  expect(reviewApplies({ ...pending, readout: boardView().readout })).toBe(false);
  expect(reviewApplies(null)).toBe(false);
});

it('reports backup progress before showing any write or revert controls', () => {
  const progress = root(ApplyProgress({ model: null, blocked: null, state: { kind: 'backingUp', done: 2, of: 5 } }));
  expect(progress.props['role']).toBe('status');
  expect(text(progress)).toContain('2 of 5 groups read');
  expect(all(progress, e => e.tag === 'button')).toHaveLength(0);
});

it('distinguishes a failed write from skipped steps and shows why revert is blocked', () => {
  const step = { from: 1, to: 2, words: '1 to 2' };
  const show = (revertable: boolean, blocked: string | null) => root(ApplyProgress({
    model: null, blocked,
    state: {
      kind: 'failed', mode: 'apply', message: 'Read failed', backupName: 'before.json', revertable,
      revert: revertable ? { guard: { writeId: 1, boardId: 'test', fb: 450.02, fbs: null, epoch: 1, expected: { xvm: 2 } }, changes: [] } : null,
      steps: [
        { ...step, key: 'xvm', label: 'X', status: 'failed', detail: 'No reply' },
        { ...step, key: 'yvm', label: 'Y', status: 'notRun' },
      ],
    },
  }));
  const progress = show(true, 'Disconnected');
  expect(progress.props['role']).toBe('alert');
  expect(text(progress)).toContain('before.json');
  expect(text(one(progress, byAttr('data-apply-step', 'xvm')))).toContain('No reply');
  expect(text(one(progress, byAttr('data-apply-step', 'yvm')))).toContain('Not written');
  const revert = byAttr('data-action', 'revert-settings');
  expect(one(progress, revert).props).toMatchObject({ disabled: true, title: 'Disconnected' });
  expect(one(show(true, null), revert).props['disabled']).toBe(false);
  expect(all(show(false, null), revert)).toHaveLength(0);
});

it('keeps plain labels in both levels and toggles help for the selected setting', () => {
  const defs = settingsDefsFor('tinyg-en')!;
  const label = defs.tokens.get('xvm')!.label;
  const setOpen = vi.fn();
  const show = (advanced: boolean, open: string | null) => rootUntil(SettingsTable({
    items: [{ kind: 'row', key: 'xvm', group: 'x' }], defs, view: null, advanced, open, setOpen,
  }), [SettingControl]);
  const simple = show(false, null);
  expect(text(one(simple, byAttr('scope', 'row')))).toContain(label);
  expect(all(simple, e => e.tag === 'code')).toHaveLength(0);
  const help = byAttr('aria-label', 'What ' + label + ' does');
  (one(simple, help).props['onClick'] as () => void)();
  expect(setOpen).toHaveBeenCalledWith('xvm');
  const advanced = show(true, 'xvm');
  expect(text(one(advanced, e => e.tag === 'code'))).toBe('xvm');
  expect(one(advanced, help).props['aria-expanded']).toBe('true');
  (one(advanced, help).props['onClick'] as () => void)();
  expect(setOpen).toHaveBeenLastCalledWith(null);
});

it.each([['xjd', null, false], ['xtm', 'W20', true]] as const)('shows the direction warning only when the overlay requires it for %s', (key, afterWrite, warn) => {
  const steps = [{ key, afterWrite, label: key, from: 1, to: 2, words: '1 to 2', status: 'verified' as const }];
  const result = root(ApplyProgress({ model: null, blocked: null, state: { kind: 'done', backupName: 'before.json', mode: 'apply', steps } }));
  expect(text(result).includes('Direction and distance are not verified')).toBe(warn);
});
