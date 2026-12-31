/** "Saved on this computer", folded under the card: this board's settings backups, each with Download. */
import { h, type ComponentChild } from 'preact';
import type { UpdateView } from './updateView.ts';

const KIND: Readonly<Record<string, string>> = { 'before-update': 'Before update', 'before-apply': 'Before restore' };

export function savedBackups({ hub, id, flash, controller, act }: UpdateView): ComponentChild {
  const backups = hub?.settings.filter((b) => b.boardId === (id?.id ?? flash?.boardId)) ?? [];
  return hub && backups.length > 0
    ? h('details', { class: 'fw-options update-saved', 'data-step': 'saved-backups' },
      h('summary', null, 'Saved on this computer', h('small', null, String(backups.length))),
      h('div', { class: 'fw-options-body' }, backups.map((b) =>
        h('div', { key: b.id, class: 'fw-option' },
          h('div', null, h('strong', null, KIND[b.trigger] ?? 'Settings'), h('div', { class: 'fine' }, b.takenAt.replace('T', ' ').slice(0, 16))),
          h('button', { type: 'button', class: 'small', onClick: () => act(async () => {
            await controller!.hub!.actions.exportSettings(b.id);
            return null;
          }) }, 'Download')))))
    : null;
}
