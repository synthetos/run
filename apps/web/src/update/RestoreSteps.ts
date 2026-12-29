import { h, type ComponentChild } from 'preact';
import type { UpdateView } from './updateView.ts';
import { w45, w46 } from '@synthetos/safety';
import type { PostFlashView } from '../machine-worker/flashTypes.ts';
import { signalText } from '../shell/signal.tsx';
import { ConfirmSettings } from '../firmware/ConfirmSettings.tsx';

function restoreControls({ controller, state, act }: UpdateView, post: PostFlashView): ComponentChild {
  const s = state.message?.snapshot;
  return post.phase === 'restoreRequired'
    ? h(
        'div',
        null,
        h('p', { 'data-safety': 'W45' }, ...signalText(w45({ count: post.differences.length }))),
        h(
          'table',
          null,
          h('thead', null, h('tr', null, h('th', null, 'Setting'), h('th', null, 'Backup'), h('th', null, 'Now'))),
          h(
            'tbody',
            null,
            post.differences.map((d) =>
              h('tr', { key: d.key }, h('td', null, d.key), h('td', null, String(d.backup)), h('td', null, String(d.board ?? 'not read'))),
            ),
          ),
        ),
        s?.overlays.includes('UNKNOWN')
          ? h(
              'div',
              { class: 'update-verify' },
              h(
                'p',
                null,
                'Before restoring settings, check that nothing is moving and the machine is where you expect. This only allows restoring settings here; the workspace needs its own position check.',
              ),
              h(
                'button',
                { onClick: () => act(() => controller!.flash({ op: 'restorePositionVerify' })), 'data-action': 'restore-position-verify' },
                'Allow settings restore',
              ),
            )
          : null,
        h(
          'button',
          {
            class: 'primary',
            disabled: s?.overlays.includes('UNKNOWN') || state.apply.kind === 'writing' || state.apply.kind === 'backingUp',
            onClick: () => act(() => controller!.hub!.actions.restore()),
            'data-action': 'restore-after-flash',
          },
          'Restore my settings',
        ),
      )
    : null;
}

function switchCheck({ controller, state, hub, act }: UpdateView, post: PostFlashView): ComponentChild {
  return post.phase === 'switchCheck'
    ? h(
        'div',
        { 'data-step': state.mainsConfirmed ? 'switches' : 'mains' },
        h('p', null, 'Your settings match the backup.'),
        h('h3', null, '7. Check mains and switches'),
        h(
          'label',
          null,
          h('input', {
            type: 'checkbox',
            checked: state.mainsConfirmed,
            onChange: (e: Event) => controller?.patch({ mainsConfirmed: (e.currentTarget as HTMLInputElement).checked }),
            'data-action': 'mains-confirm',
          }),
          ' Spindle mains are still switched off.',
        ),
        state.mainsConfirmed
          ? h(
              'div',
              null,
              h('p', { 'data-safety': 'W46' }, ...signalText(w46())),
              h(
                'ul',
                { class: 'update-list' },
                post.inputs.map((i) =>
                  h(
                    'li',
                    { key: i.input },
                    `${i.label}: ${i.seenOpen && i.seenClosed ? 'pressed and released' : i.seenClosed ? 'release it' : 'press it'}`,
                  ),
                ),
              ),
              post.inputs.length === 0 ? h('p', null, 'No limit switches are configured. Confirm to finish.') : null,
              hub?.pollingSwitches
                ? h('p', { role: 'status' }, 'Watching the switches…')
                : h(
                    'button',
                    { onClick: () => controller?.hub?.actions.startSwitchCheck(), 'data-action': 'switch-test-start' },
                    'Start the switch test',
                  ),
              h(
                'button',
                {
                  class: 'primary',
                  disabled: !post.inputs.every((i) => i.seenOpen && i.seenClosed),
                  onClick: () => act(() => controller!.hub!.actions.finishSwitchCheck()),
                  'data-action': 'switch-test-done',
                },
                'All switches checked',
              ),
            )
          : null,
      )
    : null;
}

export function restoreStep(view: UpdateView): ComponentChild {
  const { post, state } = view;
  return post && post.phase !== 'clear'
    ? h(
        'section',
        { class: 'update-card', 'data-step': 'restore', 'data-post-flash': post.phase },
        h('h2', null, '6. Check your settings'),
        state.hub?.step.kind === 'failed' && state.hub.step.source === 'compare' && post.phase !== 'switchCheck'
          ? h('p', { role: 'alert', class: 'update-error' }, state.hub.step.message)
          : post.phase === 'awaitingRead' ? h('p', { role: 'status' }, 'Reading and comparing your settings with the backup…') : null,
        post.restoreNotes?.map(note => h('p', { key: note }, note)),
        restoreControls(view, post),
        state.apply.kind === 'writing' || state.apply.kind === 'backingUp'
          ? h('p', { role: 'status' }, 'Restoring one setting at a time and reading each back…')
          : null,
        state.apply.kind === 'failed' ? h('p', { role: 'alert' }, state.apply.message) : null,
        switchCheck(view, post),
      )
    : null;
}

export function confirmRestore({ state, id, post, controller }: UpdateView): ComponentChild {
  return state.changes.length
    ? h(ConfirmSettings, {
        restoreOnly: true,
        changes: state.changes,
        boardId: id?.id ?? null,
        blocked: post?.phase !== 'restoreRequired',
        onCancel: () => controller?.patch({ changes: [] }),
        onConfirm: () => void controller?.applyRestore(),
      })
    : null;
}

export function doneStep({ done, id, post }: UpdateView): ComponentChild {
  return done
    ? h(
        'section',
        { class: 'update-card', 'data-step': 'done' },
        h('h2', null, `8. Done. Your TinyG runs ${id?.fb?.toFixed(2) ?? 'the checked firmware'}.`),
        post?.restoreNotes?.map(note => h('p', { key: note }, note)),
        post?.restoreNeeded ? h('p', null, 'Your settings are restored.') : null,
        post?.switchesChanged ? h('p', null, 'The switch check is complete.') : null,
        h('a', { href: '/' }, 'Open the workspace'),
        h('div', { id: 'update-done-links' }),
      )
    : null;
}

export function savedBackups({ hub, id, flash, controller, act }: UpdateView): ComponentChild {
  const backups = hub?.settings.filter((b) => b.boardId === (id?.id ?? flash?.boardId)) ?? [];
  return hub && backups.length > 0
    ? h(
        'section',
        { class: 'update-card', 'data-step': 'saved-backups' },
        h('h2', null, 'Saved on this computer'),
        h(
          'ul',
          { class: 'update-list' },
          backups.map((b) =>
            h(
              'li',
              { key: b.id },
              h(
                'span',
                null,
                `${b.trigger === 'before-update' ? 'Before update' : b.trigger === 'before-apply' ? 'Before restore' : 'Settings'} · ${b.takenAt.replace('T', ' ').slice(0, 16)}`,
              ),
              h(
                'button',
                {
                  onClick: () =>
                    act(async () => {
                      await controller!.hub!.actions.exportSettings(b.id);
                      return null;
                    }),
                },
                'Download',
              ),
            ),
          ),
        ),
      )
    : null;
}
