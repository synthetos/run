/**
 * Live feed and spindle overrides (owner 2026-11-15: bounded, no keyboard bindings, no preview changes). They sit in
 * the Run card right above Pause and Stop job, in one place from the first line to the last (owner 2026-12-31).
 */
import { h } from 'preact';
import { useState } from 'preact/hooks';
import type { SnapshotMessage } from '../../machine-worker/rpc.ts';
import { uiLevel } from '../jobWorkflow.ts';
import type { WorkspaceModel } from '../model.ts';
import { blockedWords, heldWords, noteTitle, overrideNote, slowFeed, unread, type Reading } from './overrideNote.ts';
import { OverridePresses, type Channel } from './overridePresses.ts';

type SessionSnapshot = SnapshotMessage['snapshot'];

/** The session takes a change in these phases. */
const TAKES = new Set(['running', 'draining', 'ending', 'paused', 'breakpoint', 'programStop']);
/** While a hold comes or goes the rows stay, with their buttons off. */
const TURNING = new Set(['pausing', 'resuming']);

export function overrideVisible(snapshot: SessionSnapshot | null): boolean {
  return snapshot !== null && (snapshot.identity?.fb ?? 0) >= 450.06 &&
    snapshot.classification?.dialectId === 'tinyg-en' &&
    snapshot.job !== null && (TAKES.has(snapshot.job.phase) || TURNING.has(snapshot.job.phase));
}

function OverrideRow({ channel, reading, blocked, note, change }: {
  readonly channel: Channel; readonly reading: Reading | undefined; readonly blocked: boolean; readonly note: string | null;
  /** `step` null: back to 100%. */
  readonly change: (channel: Channel, step: number | null) => void;
}) {
  const waiting = unread(reading), value = reading?.requested ?? 100;
  const disabled = blocked || waiting || reading?.permitted === false, label = channel === 'feed' ? 'Feed' : 'Spindle';
  return h('div', { class: 'ov-row', 'data-override': channel },
    h('span', { class: 'ov-label' }, label),
    h('strong', { class: 'ov-value', 'aria-live': 'polite' }, waiting ? '—' : `${value}%`),
    h('div', { class: 'override-buttons', role: 'group', 'aria-label': `${label} override` },
      h('button', { type: 'button', class: 'small', disabled: disabled || value <= 10, onClick: () => change(channel, -10), 'aria-label': `${label} minus 10%` }, '−10%'),
      h('button', { type: 'button', class: 'small', disabled, onClick: () => change(channel, null), 'aria-label': `${label} 100%` }, '100%'),
      h('button', { type: 'button', class: 'small', disabled: disabled || value >= 150, onClick: () => change(channel, 10), 'aria-label': `${label} plus 10%` }, '+10%')),
    h('p', { class: 'ov-note' },
      uiLevel.value.value === 'advanced' && !waiting ? h('span', null, `${String(reading?.effective)}% in effect`) : null,
      h('span', { class: 'ov-reason', role: 'status', title: noteTitle(note) }, note)));
}

/** `starved`: the planner has been short of lines for over half a second (PreviewPanel.tsx). */
export function OverrideControls({ model, starved = false }: { readonly model: WorkspaceModel | null; readonly starved?: boolean }) {
  const [refusals, setRefusals] = useState<Readonly<Partial<Record<Channel, string | null>>>>({});
  const [presses] = useState(() => new OverridePresses());
  const view = model?.live.value ?? null;
  const snapshot = view?.message?.snapshot ?? null;
  if (view === null || !overrideVisible(snapshot) || !snapshot) return null;
  const overrides = snapshot.overrides, send = model?.actions.value?.job;
  const refuse = (channel: Channel, reason: string | null): void => { setRefusals((all) => ({ ...all, [channel]: reason })); };
  const change = (channel: Channel, step: number | null): void => {
    refuse(channel, null);
    const percent = presses.press(channel, step, model?.live.peek().message?.snapshot.overrides, Date.now());
    void send?.({ op: 'override', channel, percent }).then(reason => {
      if (reason !== null) presses.refused(channel);
      refuse(channel, reason);
    });
  };
  const words = blockedWords(view, snapshot), blocked = controlsBlocked(snapshot, send === undefined);
  const row = (channel: Channel) => {
    const reading = overrides?.[channel];
    // The board's own refusal names no row: it is said once, on the first.
    const refusal = refusals[channel] ?? (channel === 'feed' ? overrides?.error ?? null : null);
    const held = reading?.capped === true ? heldWords(channel, view, snapshot) : '';
    const slow = channel === 'feed' ? slowFeed(snapshot.job, starved) : null;
    return h(OverrideRow, { channel, reading, blocked, note: overrideNote({ blocked: words, refusal, reading, held, slow }), change });
  };
  return h('section', { class: 'ov-block', 'aria-label': 'Live overrides', 'data-region': 'overrides' }, row('feed'), row('spindle'));
}

function controlsBlocked(snapshot: SessionSnapshot, noSender: boolean): boolean {
  return snapshot.overlays.length !== 0 || snapshot.job?.stopping === true || TURNING.has(snapshot.job?.phase ?? '') || noSender;
}
