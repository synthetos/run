/**
 * The Inputs tab (Board settings spec §5.4, mockup 2026-11-18-board-config-inputs): switch contact once at the top,
 * one row per input with every mode by meaning (the data's `inputs` and value lists), and the homing summary with
 * one line per consequence, each axis linking to its Homing section on Axes. Every control is a `SettingControl`:
 * pending changes collect for Review and apply; a read-only board shows them locked.
 *
 * Test switches (live input state) is not built yet: it waits for the safety review and bench checks BC-1 to BC-4.
 * The seam is the optional `states` prop (input-state token → value, e.g. `{ in1: 0 }`): when given, a Now column
 * shows Pressed, Released or Off. Nothing here reads the inputs.
 */
import { h, type ComponentChild } from 'preact';
import { changeRisk, type SettingsFile } from '@synthetos/schema';
import { connectorPins, settingMeta, settingsOf } from '../../boardFacts.ts';
import { boardTab, followBoardLink } from '../../boardNavigation.ts';
import type { LiveView } from '../../model.ts';
import { Dismissable } from '../../notes/Dismissable.tsx';
import { defsFor } from '../../settings/defs.ts';
import { plannedDrafts } from '../../settings/editGate.ts';
import { SettingControl } from '../../settings/SettingControl.tsx';
import { homingSummary, inputConsequences, inputRows, pendingConsequences, type InputRow } from './inputsModel.ts';
import { Empty, type Settings } from './shared.tsx';
import { SubTabs, subTabChoice, type SubTab } from './subTabs.tsx';

type States = Readonly<Record<string, number>>;

const STATE_WORDS: Readonly<Record<NonNullable<InputRow['state']>, string>> = { pressed: 'Pressed', released: 'Released', off: 'Off' };

/** The current value's help sentence from the data, if it has one. */
function valueHelp(key: string, view: LiveView | null): string | null {
  const meta = settingMeta(key, view?.readout.dialectId ?? null);
  const v = plannedDrafts(view)[key] ?? view?.readout.settings[key];
  return meta.values?.find((x) => x.value === v)?.help ?? null;
}

/** One contact setting in the card's header line; the value's help sentence from the data is its tooltip. */
function ContactRow({ label, k, view }: { readonly label: string; readonly k: string; readonly view: LiveView | null }): ComponentChild {
  const help = valueHelp(k, view);
  return h('span', { class: 'contact-row' }, h('span', { class: 'contact-label', title: help ?? undefined }, label), h(SettingControl, { k, view }));
}

/** Switch contact, set once for every switch input, on the card's header line so the table fits (owner walk 2026-11-19). */
function ContactLine({ view, defs }: { readonly view: LiveView | null; readonly defs: SettingsFile }): ComponentChild {
  const probe = defs.probeContact;
  return h(
    'span',
    { class: 'contact-line', 'data-region': 'switch-contact' },
    h(ContactRow, { label: 'Limit and homing switches', k: 'st', view }),
    // A probe contact the firmware fixes has no row: there is nothing to set (owner walk, 2026-11-19).
    probe?.token === undefined ? null : h(ContactRow, { label: 'Probe input', k: probe.token, view }),
  );
}

function InputRowView({ r, view, live }: { readonly r: InputRow; readonly view: LiveView | null; readonly live: boolean }): ComponentChild {
  const risk = r.pending && r.planned !== null ? changeRisk(view?.readout.dialectId ?? '', r.functionKey, r.board ?? undefined, r.planned) : null;
  return h(
    'tr',
    { key: r.id, class: r.pending ? 'drafted' : undefined },
    h('th', { scope: 'row' }, h('strong', null, r.label), ' ', h('small', { class: 'pin-ref' }, r.pin)),
    live ? h('td', { 'data-input-state': r.id }, r.state === null ? 'Not read' : STATE_WORDS[r.state]) : null,
    h('td', null, h(SettingControl, { k: r.functionKey, view })),
    h('td', null, risk?.highRisk === true ? h('span', { class: 'tag danger' }, 'High risk') : null),
  );
}

function InputTable({ view, defs, rows, live }: { readonly view: LiveView | null; readonly defs: SettingsFile; readonly rows: readonly InputRow[]; readonly live: boolean }): ComponentChild {
  const head = ['Input', ...(live ? ['Now'] : []), 'What it does', ''];
  return h(
    'section',
    { class: 'cfg-section board-card', 'data-region': 'switch-inputs' },
    h('div', { class: 'sec-head' }, h('h3', { class: 'tan-label' }, 'Switch inputs'), h('span', { class: 'grow' }), h(ContactLine, { view, defs })),
    h('table', { class: 'cfg-table inputs-table' }, h('thead', null, h('tr', null, ...head.map((t) => h('th', { scope: 'col', key: t }, t)))), h('tbody', null, rows.map((r) => h(InputRowView, { key: r.id, r, view, live })))),
    h(Dismissable, { id: 'board/inputs-pullups', label: 'the inputs note', inNotes: false }, h('p', { class: 'fine' }, 'Inputs have 2.7 kΩ pull-ups to 3.3 V.')),
  );
}

function inputAxes(defs: SettingsFile): string[] {
  return [...new Set(defs.inputs.map((i) => /^([a-z])s[nx]$/.exec(i.function)?.[1]).filter((a): a is string => a !== undefined))];
}

function HomingSection({ defs, settings, planned, pending }: { readonly defs: SettingsFile; readonly settings: Settings; readonly planned: Settings; readonly pending: boolean }): ComponentChild {
  const lines = inputConsequences(defs, settings, planned);
  const axes = inputAxes(defs);
  const forAxis = (axis: string): readonly string[] => lines.filter((l) => l.startsWith(`${axis.toUpperCase()} `));
  const rest = lines.filter((l) => !axes.some((a) => l.startsWith(`${a.toUpperCase()} `)));
  return h(
    'section',
    { class: 'cfg-section board-card', 'data-region': 'homing-summary' },
    h('div', { class: 'sec-head' }, h('h3', { class: 'tan-label' }, pending ? 'Homing, with the pending changes' : 'Homing')),
    homingSummary(defs, planned, axes).map((x) =>
      h('div', { key: x.axis, class: 'homing-row', 'data-region': 'homing-row' },
        h('a', { class: 'chip', href: `#board-axis-${x.axis}-homing`, 'data-axis-link': x.axis, title: 'Homing speeds and backoffs are on Axes', onClick: (event: MouseEvent) => { followBoardLink(event); subTabChoice.axes.value = x.axis; boardTab.value = 'axes'; } }, x.text),
        forAxis(x.axis).map((l) => h('span', { key: l, class: 'note', 'data-region': 'input-consequences' }, l))),
    ),
    rest.length === 0 ? null : h('div', { class: 'consequences', 'data-region': 'input-consequences' }, rest.map((l) => h('p', { key: l, class: 'note' }, l))),
  );
}

/** A dialect without a settings file: the board's switch inputs with their raw values, nothing editable. */
function RawInputs({ view }: { readonly view: LiveView | null }): ComponentChild {
  const pins = [...connectorPins('J7'), ...connectorPins('J8')].filter((p) => p.role === 'input');
  return h(
    'section',
    { class: 'cfg-section board-card' },
    h('div', { class: 'sec-head' }, h('h3', { class: 'tan-label' }, 'No definition yet'), h('span', { class: 'fine' }, 'Reported by the board. Run has no description for these, so they are shown as read and never changed.')),
    h('table', { class: 'cfg-table' }, h('tbody', null, pins.map((p) => h('tr', { key: p.ref }, h('th', { scope: 'row' }, h('strong', null, p.label), ' ', h('small', { class: 'pin-ref' }, p.ref)), h('td', null, h(SettingControl, { k: p.keys[0] as string, view })))))),
  );
}

export function InputsTab({ view, states }: { readonly view: LiveView | null; readonly states?: States }): ComponentChild {
  const settings = settingsOf(view);
  if (Object.keys(settings).length === 0) return h('div', { class: 'scroll-region' }, h(Empty, { view }));
  const defs = defsFor(view);
  if (defs === null) return h('div', { tabindex: 0, class: 'scroll-region cfg-scroll' }, h(RawInputs, { view }));
  const drafts = plannedDrafts(view);
  const rows = inputRows(defs, settings, drafts, states);
  const planned = { ...settings, ...drafts };
  const checks = pendingConsequences(defs, settings, planned).length;
  // Two views, so neither scrolls (owner walk 2026-11-19): the switches, then homing with the checks of the changes.
  const tabs: readonly SubTab[] = [{ id: 'switches', label: 'Switches' }, { id: 'homing', label: 'Homing', ...(checks === 0 ? {} : { badge: String(checks) }) }];
  const part = (id: string): ComponentChild => (id === 'homing'
    ? h(HomingSection, { defs, settings, planned, pending: rows.some((r) => r.pending) })
    : h(InputTable, { view, defs, rows, live: states !== undefined }));
  return h('div', { tabindex: 0, class: 'scroll-region cfg-scroll inputs-tab' }, h(SubTabs, { name: 'Inputs', prefix: 'board-inputs', tabs, choice: subTabChoice.inputs, render: part }));
}
