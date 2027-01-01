import { expect, it, vi } from 'vitest';
import type { VNode } from 'preact';
import { ChoiceModal } from '../src/workspace/run/ChoiceModal.ts';
import { DialogWrap } from '../src/workspace/dialogs/DialogWrap.tsx';
import { focusOnMount } from '../src/workspace/dialogs/refs.ts';

/** The buttons as made, with their refs (tree.ts keeps only props). */
function buttons(node: unknown): VNode<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  const vnode = node as VNode<Record<string, unknown>> | null;
  if (vnode === null || typeof vnode !== 'object') return [];
  return vnode.type === 'button' ? [vnode] : buttons(vnode.props['children']);
}

it('blockers and OK-only choices have no shared Escape/backdrop handler, even if given a callback', () => {
  const onDismiss = vi.fn();
  for (const label of ['OK', 'Review settings', 'Home all']) {
    const modal = ChoiceModal({ title: 'Blocked', body: 'Needs you', onDismiss, choices: [{ id: 'choice', label, onClick: vi.fn() }] }) as VNode;
    expect(modal.type).toBe(DialogWrap); expect(modal.props).not.toHaveProperty('onDismiss');
  }
  expect(onDismiss).not.toHaveBeenCalled();
});
it('the last choice has the focus, as "Use the project\'s setup" needs; only a dialog that says so gives it to Cancel (SQ-1)', () => {
  const props = { title: 'Choose', body: 'Which?', choices: [{ id: 'leave', label: 'Cancel', onClick: vi.fn() }, { id: 'use', label: 'Use it', onClick: vi.fn() }] };
  const focused = (extra: { focusCancel?: boolean }) => buttons(ChoiceModal({ ...props, ...extra })).filter(b => b.ref === focusOnMount).map(b => b.props['data-action']);
  expect(focused({})).toEqual(['use']);
  expect(focused({ focusCancel: true })).toEqual(['leave']);
});
it('only explicit Cancel/Not now callbacks opt into shared dismissal', () => {
  const onDismiss = vi.fn();
  for (const label of ['Cancel', 'Not now']) {
    const props = { title: 'Confirm', body: 'Continue?', choices: [{ id: 'cancel', label, onClick: onDismiss }] };
    expect((ChoiceModal(props) as VNode).props).not.toHaveProperty('onDismiss');
    const modal = ChoiceModal({ ...props, onDismiss }) as VNode<{ onDismiss: () => void }>;
    expect(modal.type).toBe(DialogWrap); modal.props.onDismiss();
  }
  expect(onDismiss).toHaveBeenCalledTimes(2);
});
