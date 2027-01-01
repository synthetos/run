import { comparisonDetails } from '../firmware/comparisonDetails.ts';
import { h, type ComponentChild } from 'preact';
import type { UpdateView } from './updateView.ts';
import { w45, w46 } from '@synthetos/safety';
import type { PostFlashView } from '../machine-worker/flashTypes.ts';
import { CHECK_BOARD } from '../machine-worker/settingGuard.ts';
import { signalText } from '../shell/signal.tsx';
import { ConfirmSettings } from '../firmware/ConfirmSettings.tsx';
import { UpdateDone, type DoneFlash } from '../workspace/views/firmware/UpdateDone.tsx';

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
        h('h3', null, 'Check mains and switches'),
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

/** Why the restore stopped. A board that is silent or restarted is not read again here: the page asks to reconnect. */
function stoppedWords(message: string, overlays: readonly string[]): string {
  const unread = overlays.includes('STALE') || overlays.includes('FAULT');
  return unread && !message.endsWith(CHECK_BOARD) ? `${message} ${CHECK_BOARD}` : message;
}

export function restoreStep(view: UpdateView): ComponentChild {
  const { post, state } = view;
  return post && post.phase !== 'clear'
    ? h(
        'section',
        { class: 'fw-sheet fw-body update-restore', 'data-step': 'restore', 'data-post-flash': post.phase },
        h('h2', null, 'Check your settings'),
        state.hub?.step.kind === 'failed' && state.hub.step.source === 'compare' && post.phase !== 'switchCheck'
          ? h('p', { role: 'alert', class: 'update-error' }, state.hub.step.message)
          : post.phase === 'awaitingRead' ? h('p', { role: 'status' }, 'Reading and comparing your settings with the backup…') : null,
        comparisonDetails(post),
        restoreControls(view, post),
        state.apply.kind === 'writing' || state.apply.kind === 'backingUp'
          ? h('p', { role: 'status' }, 'Restoring one setting at a time and reading each back…')
          : null,
        state.apply.kind === 'failed' ? h('p', { role: 'alert' }, stoppedWords(state.apply.message, state.message?.snapshot.overlays ?? [])) : null,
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

/** The flash view when this page watched the update; after a reload, the board as it reports now (no "was"). */
function doneFlash({ flash, id }: UpdateView): DoneFlash {
  if (flash?.phase === 'done' && flash.versionCheck?.ok) return flash;
  const fb = typeof id?.fb === 'number' ? id.fb : null;
  const board = typeof id?.id === 'string' ? id.id : null;
  return { id: -1, boardId: board, board: { id: board, hv: typeof id?.hv === 'number' ? id.hv : null, fb: null, fv: null },
    versionCheck: { ok: true, reported: fb, expected: fb }, result: null };
}

/**
 * Board → Firmware's done card, with its Details folded (what was compared and what was not). A setting the board
 * keeps at another value and a changed work offset are named on the card itself.
 */
export function doneStep(view: UpdateView): ComponentChild {
  const { done, post, hub, state } = view;
  const flash = doneFlash(view);
  return done && typeof flash.versionCheck?.reported === 'number'
    ? h('div', { 'data-step': 'done' }, h(UpdateDone, { flash, post: post ?? null, hub, advanced: true, standalone: true,
      defaulted: state.message?.snapshot.notices?.settingsDefaulted !== undefined }))
    : null;
}
