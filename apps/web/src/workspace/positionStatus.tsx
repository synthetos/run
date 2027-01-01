/**
 * The Position panel's status (owner, 2026-11-09): plain text in place of a row of pills. "G54 · Tool T0", and under
 * it how far the position can be trusted, so that the panel keeps its height when homing changes. "Not homed" opens W34 when clicked or hovered (SAFETY H51 as amended: on the pane W34 is
 * the Not homed word's help); the other homing words carry their own help (positionTag.ts).
 */
import { h, type ComponentChild } from 'preact';
import { w34 } from '@synthetos/safety';
import { ContextHelp } from '../shell/ContextHelp.tsx';
import { signalText } from '../shell/signal.tsx';
import { HomingTag } from './positionTag.tsx';

export interface PositionStatusProps {
  /** The active coordinate system as reported ("G54"), or null when not known. */
  readonly wcs: ComponentChild;
  /** All configured axes switch-homed, false when not, null when not known. */
  readonly homed: boolean | null;
  /** The axes that are not homed, when only some are not: "Z and A". */
  readonly missing?: string;
  /** How the session saw the position set on this link, if it did. */
  readonly by: 'homing' | 'hand' | undefined;
  /** The tool the board reports, if any. */
  readonly tool: number | null;
  /** A temporary offset (G92) is in force: the work positions are shifted by it. */
  readonly temporary?: boolean;
}

export function PositionStatus({ wcs, homed, missing, by, tool, temporary = false }: PositionStatusProps): ComponentChild {
  const facts = [
    h('span', { key: 'wcs', 'data-position': 'wcs' }, wcs ?? '—'),
    tool === null ? null : h('span', { key: 'tool', 'data-position': 'tool' }, `Tool T${tool}`),
  ];
  const trust = [
    homed === false && by === 'hand' ? HomingTag(true, by) : null,
    homed === false
      ? h('span', { key: 'homing', class: 'pos-word warn', 'data-position': 'homing' }, h(ContextHelp, { id: 'w34-help', label: 'Not homed: about moving before homing', safety: 'W34', trigger: missing ? missing + ' not homed' : 'Not homed', below: true }, ...signalText(w34())))
      : HomingTag(homed, by),
    temporary ? h('span', { key: 'g92', class: 'pos-word warn', 'data-position': 'g92', title: 'A temporary offset (G92) is in force: work positions are shifted by it.' }, 'G92 on') : null,
  ];
  return h('span', { class: 'pos-status-line', 'data-position': 'status' }, separated(facts), ' ', h('span', { class: 'pos-trust' }, separated(trust)));
}

/** Each part after the first carries its own separator, so a wrapped line never ends on a dot. */
function separated(parts: readonly ComponentChild[]): ComponentChild {
  return parts.filter((p) => p !== null).map((p, i) => (i === 0 ? p : h('span', { key: `part${i}`, class: 'pos-part' }, h('span', { class: 'pos-sep', 'aria-hidden': 'true' }, ' · '), p)));
}
