/**
 * The sign-in front door (docs/superpowers/specs/2026-11-16-first-run-design.md §5.2): the workspace dimmed under
 * one dialog with the run wordmark and a single "Continue with GitHub" link. The link is a plain `<a>` to the
 * Worker's `/auth/login` (run's CSP has `form-action 'none'`); nothing here touches browser storage. The rest of the
 * page is `inert` while locked (AppShell), which keeps Tab inside the dialog.
 */
import { LOCAL_STORAGE_NOTE, supportsAccountSync } from '../workspace/cloud/syncHost.ts';
import { h, type ComponentChild } from 'preact';
import { GitHubMark } from '../brand/GitHubMark.tsx';
import { RunWordmark } from '../brand/RunWordmark.tsx';
import { signal } from '@preact/signals';
import type { WorkspaceModel } from '../workspace/model.ts';
import { liveNow } from '../workspace/liveNow.ts';
import { storageReady } from '../memberScope.ts';
import { accountState, signInHref, signOut } from '../live/account.ts';
import { trackMachineStrip } from '../wizard/safetyBarOffset.ts';
import { Icon } from '../workspace/icons.ts';
import { gateState, hostedOrigin, type GateKind } from './gateState.ts';
import { CONTACT_HREF, OVERVIEW_HREF } from './links.ts';

export const GATE_TITLE = 'Sign in to use Run';
export const GATE_TEXT = 'Run keeps your machines, tools, materials and projects in your Synthetos account. Use your GitHub account to sign in.';
export const GATE_BUTTON = 'Continue with GitHub';
export const GATE_NEW = 'Accounts are invite-only for now.';
export const GATE_OVERVIEW = 'What is Run? Read the overview';
export const GATE_SOON = 'Sign-in is unavailable on this site. Accounts are invite-only for now.';
export const GATE_DOWN = 'Run could not check your sign-in. Check your connection and reload the page.';

/** Stable identity: Preact then calls it on mount and unmount only, never on a parent's re-render. */
export const focusOnMount = (el: HTMLElement | null): void => { el?.focus(); };

const clearing = signal(false);

function outageBody(model: WorkspaceModel | null, message?: string | null): ComponentChild[] {
  const live = (): boolean => liveNow(model);
  const blocked = (): boolean => clearing.value || live();
  const clear = async (): Promise<void> => {
    if (blocked()) return;
    clearing.value = true;
    try { await signOut(live); } finally { clearing.value = false; }
  };
  return [
    h(RunWordmark, { height: 44, label: 'run' }),
    h('h2', { id: 'gate-title' }, 'Accounts is unavailable'),
    h('p', { class: 'gate-text', role: 'alert' }, message ?? GATE_DOWN),
    h('button', { type: 'button', class: 'primary gate-button', disabled: blocked(), ref: focusOnMount,
      onClick: () => { if (!blocked()) location.reload(); } }, 'Retry'),
    h('button', { type: 'button', 'data-action': 'sign-out', disabled: blocked(), onClick: clear }, 'Sign out of Run'),
    live() ? h('p', { class: 'gate-fine' }, 'Disconnect the machine first.') : null,
  ];
}

function gateBody(kind: GateKind, href: string, message?: string | null): ComponentChild[] {
  const offered = kind === 'sign-in' || kind === 'unavailable';
  return [
    h(RunWordmark, { height: 44, label: 'run' }),
    h('h2', { id: 'gate-title' }, GATE_TITLE),
    h('p', { class: 'gate-text' }, supportsAccountSync() ? GATE_TEXT : LOCAL_STORAGE_NOTE),
    offered ? h('a', { class: 'button primary gate-button', href, 'data-action': 'sign-in', ref: focusOnMount }, GitHubMark(18), GATE_BUTTON) : null,
    message ? h('p', { class: 'gate-fine', role: 'alert' }, message) : null,
    kind === 'unavailable' ? h('p', { class: 'gate-fine', role: 'alert' }, GATE_DOWN) : null,
    kind === 'not-offered' ? h('p', { class: 'gate-fine', 'data-gate-note': 'soon' }, GATE_SOON) : null,
    offered ? h('p', { class: 'gate-fine' }, GATE_NEW, ' ',
      h('a', { href: CONTACT_HREF, rel: 'noopener', target: '_blank' }, 'Ask for access to Run.'), ' ',
      h('a', { href: '/privacy/' }, 'Privacy')) : null,
    h('hr', { class: 'gate-rule' }),
    h('a', { class: 'gate-learn', href: OVERVIEW_HREF, rel: 'noopener', target: '_blank' }, Icon('book', 15), GATE_OVERVIEW),
  ];
}

/** Pure: null when open, the scrim alone while checking, the scrim and the dialog for the locked kinds. */
export function SignInGateView(p: { readonly kind: GateKind; readonly stops?: 'local' | 'observer' | undefined; readonly href: string; readonly message?: string | null; readonly outageModel?: WorkspaceModel | null }): ComponentChild {
  if (p.kind === 'open') return null;
  const scrim = h('div', { class: 'gate-scrim', 'aria-hidden': 'true' });
  if (p.kind === 'checking') return scrim;
  const body = p.stops === 'local' ? [
    h('h2', { id: 'gate-title' }, GATE_TITLE),
    h('p', { role: 'status' }, 'Disconnect the machine to sign in.'),
    p.message ? h('p', { role: 'alert' }, p.message) : null,
  ] : p.kind === 'unavailable' && p.outageModel !== undefined ? outageBody(p.outageModel, p.message) : gateBody(p.kind, p.href, p.message);
  return h(
    'div',
    p.stops ? { ref: trackMachineStrip, class: 'gate-with-stops' } : null,
    scrim,
    h(
      'div',
      { class: 'gate', role: 'dialog', 'aria-modal': p.stops ? 'false' : 'true', 'aria-labelledby': 'gate-title', 'data-gate': p.kind, tabindex: -1 },
      h('div', { class: 'dialog gate-dialog' }, ...body),
    ),
  );
}

/** This page's gate, from the account state and the location; a prerender has no `location` and is open. */
export function pageGate(): GateKind {
  if (!storageReady.value && accountState.value.status === 'unavailable') return 'unavailable';
  return gateState(accountState.value, typeof location === 'undefined' ? false : hostedOrigin(location.origin));
}

export function SignInGate({ model = null, gatedStop = false }: { model?: WorkspaceModel | null; gatedStop?: boolean } = {}): ComponentChild {
  const stops = gatedStop ? (liveNow(model) ? 'local' : 'observer') : undefined;
  return SignInGateView({ kind: pageGate(), stops, ...(accountState.value.signIn ? { outageModel: model } : {}), message: accountState.value.message, href: signInHref(typeof location === 'undefined' ? '/' : location.pathname) });
}
