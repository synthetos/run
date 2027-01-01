import type { BoardDefinition } from '@synthetos/schema';
import { h, type ComponentChild } from 'preact';
import {
  connectorLabel,
  dialectOf,
  plainValue,
  settingMeta,
  settingsOf,
  type PinInfo
} from '../../boardFacts.ts';
import { connected, type LiveView } from '../../model.ts';
import { defsFor } from '../../settings/defs.ts';
import { coolantText, displayReadouts, spindleText } from '../../status.ts';
import { CoolantWiringPanel } from './CoolantWiring.tsx';


/** What a pin's settings say, row by row (readouts from the status report or the read-only poll). */
function PinSettings({ pin, view }: { readonly pin: PinInfo; readonly view: LiveView | null }): ComponentChild {
  const settings = settingsOf(view);
  const dialect = dialectOf(view);
  const snapshot = view !== null && connected(view) ? view.message?.snapshot : undefined;
  const r = displayReadouts(snapshot);
  const rows = pin.keys.map((k) => {
    const meta = settingMeta(k, dialect);
    if (meta.access === 'reserved') return [meta.label, 'Reserved on this firmware', k] as const;
    if (k === 'spe') return ['Spindle, reported', spindleText(r), 'spe'] as const;
    if (k === 'cof' || k === 'com') return [k === 'cof' ? 'Flood, reported' : 'Mist, reported', coolantText(r), k] as const;
    if (k === 'spc' || k === 'spd' || k === 'sps') return null;
    return [settingMeta(k, dialect).label, plainValue(k, settings[k], dialect) ?? 'Not read', k] as const;
  });
  const shown = rows.filter((x): x is readonly [string, string, string] => x !== null);
  const coolantSeen = new Set<string>();
  return h(
    'dl',
    { class: 'facts pin-facts' },
    shown
      .filter(([label, value]) => {
        const key = `${label}${value}`;
        if (coolantSeen.has(value) && label.endsWith('reported')) return false;
        coolantSeen.add(value);
        return key !== '';
      })
      .map(([label, value, raw]) => h('div', { key: raw }, h('dt', null, label, h('small', { class: 'raw-key' }, raw)), h('dd', null, value))),
  );
}

interface CardProps {
  board?: BoardDefinition | null;
  example?: boolean;
  pin: PinInfo;
  view: LiveView | null;
  title?: string | undefined;
  axis?: string | undefined;
  strip?: ComponentChild;
  onClose(): void;
}

export function PinCard({ pin, view, onClose, board, example, strip, title, axis }: CardProps): ComponentChild {
  const detail = axis ? `Drives the ${axis} axis` : defsFor(view)?.inputs.find(i => i.pin === pin.ref)?.label ?? pin.function;
  return h(
    'section',
    { class: 'insp pin-card', 'data-pin-card': pin.ref, 'aria-labelledby': 'pin-title' },
    h('header', null, h('h2', { id: 'pin-title' }, title ?? pin.label), h('button', { type: 'button', class: 'icon-button quiet', 'data-action': 'clear-pin', 'aria-label': 'Close the pin', onClick: onClose }, '×')),
    // A switch input goes by its one name from the settings file (review finding 10); other pins by the board's words.
    h('p', { class: 'pin-function' }, detail, pin.mcu === undefined ? null : h('small', { class: 'raw-key' }, ` ${pin.mcu}`)),
    strip ?? h('p', { class: 'fine' }, connectorLabel(pin.connector, board)),
    example || pin.keys.length === 0 || pin.role === 'motor' ? null : h(PinSettings, { pin, view }),
    // What is wired to the coolant output is the machine's (owner 152), saved with it, never written to the board.
    !example && pin.keys.includes('cof') ? h(CoolantWiringPanel, null) : null,
    pin.note === undefined || pin.role === 'motor' ? null : h('p', { class: 'note' }, pin.note),
    h('p', { class: 'raw-key block' }, `Source: ${pin.src}`),
  );
}
