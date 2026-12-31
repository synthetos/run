/**
 * The Connect panel (ROADMAP P1-05): the Connect button, C1 (SAFETY §6), the
 * LIVE entry refusals, and the advisory banner while connected (H27).
 * Reads the displayed account grant; live/liveEntry.ts holds entry state. C1 text
 * comes from @synthetos/safety only (T-S32).
 */
import { accountIdentity, CONNECT_RESTRICTED } from './account.ts';
import { h, type ComponentChild } from 'preact';
import type { AdvisoryCheck } from './advisoryGate.ts';
import { ACCOUNT_TITLE } from './accountNotice.tsx';
import { ConnectRefusal } from './ConnectRefusal.tsx';
import { ConnectChecklist } from './ConnectChecklist.tsx';
import type { EntryRefusal, EntryState } from './liveEntry.ts';

export interface ConnectPanelProps {
  readonly state: EntryState;
  /** The advisory poll's block while connected, or null. */
  readonly advisoryBlocked: AdvisoryCheck | null;
  readonly connectDisabled?: boolean;
  readonly onConnect: () => void;
  readonly onConfirm: (ticked: readonly boolean[]) => void;
  readonly onCancel: () => void;
  readonly onDisconnect: () => void;
  /** A1-07: the sign-in link when this host offers sign-in (accounts decides who is admitted), else null. */
  readonly signInHref?: string | null;
}

export function advisoryText(check: Exclude<AdvisoryCheck, { ok: true }>): string {
  switch (check.reason) {
    case 'revoked':
      return `This version of the app was withdrawn by a safety advisory (${check.revocation.reason}). Reload the page to get the current version.`;
    case 'unverifiable':
      return `The safety advisory could not be verified (${check.rejection}), so this page will not connect a machine.`;
    case 'offline-no-cache':
      return 'The safety advisory could not be fetched and this browser has no verified copy, so this page will not connect a machine. Check the network and try again.';
    case 'offline-cache-too-old':
      return 'The safety advisory could not be fetched and the verified copy in this browser is more than 7 days old, so this page will not connect a machine. Check the network and try again.';
  }
}

export function refusalText(refusal: EntryRefusal): string {
  switch (refusal.kind) {
    case 'signed-out':
      return 'Sign in to connect. Connecting a machine needs a signed-in session. Pause, Stop and the other stop controls never need one.';
    case 'advisory':
      return advisoryText(refusal.check);
    case 'c1-incomplete':
      return 'Tick every box to connect.';
    case 'no-port':
    case 'open-failed':
      return refusal.message;
  }
}

/** The refusal dialog's title: the account notice names itself; every other refusal is "Not connected". */
export function refusedTitle(entry: EntryState | null): string {
  return entry?.step === 'refused' && entry.refusal.kind === 'signed-out' && !entry.refusal.signIn ? ACCOUNT_TITLE : 'Not connected';
}

export function connectPrompt(step: EntryState['step']) {
  if (step !== 'live' && accountIdentity.value?.canConnect === false) return CONNECT_RESTRICTED;
  if (step === 'checking') return 'Checking sign-in and the safety advisory…';
  if (step === 'opening') return 'Choose the port, then wait while the board is identified…';
  return null;
}

export function ConnectPanel(props: ConnectPanelProps): ComponentChild {
  const { state } = props;
  const prompt = connectPrompt(state.step);
  if (prompt === CONNECT_RESTRICTED) {
    const notice = h('p', { class: 'fine', 'data-connect': 'role-required' }, CONNECT_RESTRICTED);
    if (state.step !== 'refused' && state.step !== 'c1') return notice;
    return h('div', { class: 'live-entry' }, notice,
      h('button', { type: 'button', class: 'button', 'data-action': 'dismiss', onClick: props.onCancel }, 'Close'));
  }
  const connect = h('button', { type: 'button', class: 'button', 'data-action': 'connect', disabled: props.connectDisabled, onClick: props.onConnect }, 'Connect');
  switch (state.step) {
    case 'idle':
      return h('div', { class: 'live-entry', 'data-entry': 'idle' }, connect);
    case 'checking':
      return h('div', { class: 'live-entry', 'data-entry': 'checking', role: 'status' }, h('p', null, prompt));
    case 'opening':
      return h('div', { class: 'live-entry', 'data-entry': 'opening', role: 'status' }, h('p', null, prompt));
    case 'refused':
      return h(ConnectRefusal, { refusal: state.refusal, message: refusalText(state.refusal), signInHref: props.signInHref ?? null, onCancel: props.onCancel });
    case 'c1':
      return h(ConnectChecklist, { form: state.form, onConfirm: props.onConfirm, onCancel: props.onCancel });
    case 'live':
      return h(
        'div',
        { class: 'live-entry', 'data-entry': 'live' },
        props.advisoryBlocked !== null && !props.advisoryBlocked.ok
          ? h(
              'p',
              { class: 'overlay-banner overlay-banner-warn', role: 'alert', 'data-advisory': props.advisoryBlocked.reason },
              `${advisoryText(props.advisoryBlocked)} New jobs, Start and jogging are refused. A running job, Pause and Stop are not affected.`,
            )
          : null,
        h('button', { type: 'button', class: 'button', 'data-action': 'disconnect', onClick: props.onDisconnect }, 'Disconnect'),
      );
  }
}
