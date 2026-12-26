import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { toolMaterialLabel as toolMaterialName } from '../tools/labels.ts';
import { PurchaseLine, AddLink } from './PurchaseLinks.ts';
import { Icon } from '../icons.ts';
import { num } from '../status.ts';
import { TabBar, TabPane } from '../ui.ts';
import { Dismissable } from '../notes/Dismissable.ts';
import { isPlaceholder, type CoolantNeed, type Sourced } from '@synthetos/library';
import { deleteMaterial, doNotMachine, FAMILIES, FAMILY_COLOR, forkMaterial, material, updateMaterial, type Material, type MaterialFields, type MaterialView } from '../library.ts';

export const PLACEHOLDER_NOTE = 'Placeholder values: not yet sourced. They show the shape of the data, not machining advice.';

/** A sourced number with its placeholder flag, never a bare number. */
function sourced<T>(v: Sourced<T>, show: (value: T) => string): ComponentChild {
  return h('span', { class: 'sourced' }, show(v.value), isPlaceholder(v) ? h('span', { class: 'tag mock', title: v.note ?? 'Placeholder value: no cited source yet.' }, 'Placeholder') : null);
}

export function swatch(m: Material): ComponentChild {
  const c = FAMILY_COLOR[m.family];
  return h('svg', { class: 'key-swatch', viewBox: '0 0 12 12', 'aria-hidden': 'true' }, h('rect', { x: 0.5, y: 0.5, width: 11, height: 11, rx: 2.5, fill: `rgb(${c[0]},${c[1]},${c[2]})` }));
}

const SEVERITY_CLASS: Readonly<Record<string, string>> = { 'do-not-machine': 'danger', hazard: 'danger', caution: 'warn', info: 'info' };
const COOLANT_TEXT: Readonly<Record<CoolantNeed, string>> = { required: 'Coolant required', recommended: 'Coolant recommended', none: 'No coolant needed', avoid: 'Avoid coolant' };

export function SafetyNotes({ m, compact = false }: { readonly m: Material; readonly compact?: boolean }): ComponentChild {
  if (m.safety.length === 0) return null;
  return h('ul', { class: `safety-notes${compact ? ' compact' : ''}`, 'data-region': 'material-safety' }, m.safety.map((s, i) => h('li', { key: String(i), class: SEVERITY_CLASS[s.severity] ?? 'warn' }, s.text)));
}

/** The material's flags inline: the worst safety note and the coolant need. Icons with text, never colour alone. */
export function MaterialFlags({ m }: { readonly m: Material }): ComponentChild {
  const banned = doNotMachine(m);
  const hazard = m.safety.some((s) => s.severity === 'hazard');
  const caution = m.safety.some((s) => s.severity === 'caution');
  return h(
    'span',
    { class: 'mat-flags' },
    banned
      ? h('span', { class: 'flag danger', title: m.safety.find((s) => s.severity === 'do-not-machine')?.text }, Icon('hazard', 13), 'Do not machine')
      : hazard
        ? h('span', { class: 'flag warn', title: m.safety.filter((s) => s.severity === 'hazard').map((s) => s.text).join(' ') }, Icon('hazard', 13), 'Hazard')
        : caution
          ? h('span', { class: 'flag muted', title: m.safety.filter((s) => s.severity === 'caution').map((s) => s.text).join(' ') }, Icon('warning', 13), 'Caution')
          : null,
    banned ? null : h('span', { class: `flag coolant need-${m.coolant.need}`, title: COOLANT_TEXT[m.coolant.need] }, Icon('droplet', 13), m.coolant.need === 'required' ? 'Coolant' : m.coolant.need === 'recommended' ? 'Air or mist' : m.coolant.need === 'avoid' ? 'Keep dry' : 'Dry'),
  );
}

type MatTab = 'overview' | 'cutting' | 'links';

interface InspectorProps {
  readonly view: MaterialView;
  readonly onSelect: (id: string) => void;
  readonly onEdit: (id: string) => void;
}

type ErrorSetter = (error: string | null) => void;

function inspectorHeader({ view, onSelect, onEdit }: InspectorProps, banned: boolean, state: {
  confirm: boolean; setConfirm: (confirm: boolean) => void; error: string | null; setError: ErrorSetter;
}): ComponentChild {
  const { confirm, setConfirm, error, setError } = state;
  const m = view.material;
  const mine = view.source === 'mine';
  return h(
    'header',
    { class: 'insp-head' },
    h('div', { class: 'mat-head' }, swatch(m), h('div', { class: 'grow' }, h('h2', null, m.name), h('p', { class: 'fine' }, [FAMILIES[m.family], m.grade].filter((x) => x !== '').join(' · '))), h('span', { class: `tag${mine ? ' ok' : ''}` }, mine ? 'Mine' : 'Built-in')),
    h(
      'div',
      { class: 'mat-actions' },
      !mine && !banned
        ? h(
            'button',
            {
              type: 'button',
              class: 'small',
              'data-action': 'fork-material',
              onClick: () => {
                const id = forkMaterial(m.id);
                if (id !== null) onSelect(id);
              },
            },
            'Make my own copy',
          )
        : null,
      mine ? h('button', { type: 'button', class: 'small', 'data-action': 'edit-material', onClick: () => onEdit(m.id) }, Icon('edit', 14), 'Edit') : null,
      mine
        ? confirm
          ? h(
              'span',
              { class: 'confirm-row' },
              h('button', { type: 'button', class: 'small danger', 'data-action': 'delete-material', onClick: () => { if (!deleteMaterial(m.id)) setError('Only your own materials can be deleted.'); } }, 'Delete it'),
              h('button', { type: 'button', class: 'small quiet', 'data-action': 'cancel-delete', onClick: () => setConfirm(false) }, 'Keep'),
            )
          : h('button', { type: 'button', class: 'small quiet', 'data-action': 'ask-delete', onClick: () => setConfirm(true) }, Icon('trash', 14), 'Delete')
        : null,
    ),
    error === null ? null : h('p', { class: 'field-error', role: 'alert' }, error),
  );
}

function overviewPane(m: Material, tab: MatTab, banned: boolean): ComponentChild {
  const parent = m.forkOf === undefined ? null : material(m.forkOf.id);
  return h(
    TabPane,
    { prefix: 'mat', id: 'overview', current: tab, class: 'tpane insp-scroll' },
    h(
      'section',
      { class: 'insp' },
      h(SafetyNotes, { m }),
      m.description === '' ? null : h('p', { class: 'lede' }, m.description),
      banned
        ? null
        : h(
            'dl',
            { class: 'facts' },
            h('div', null, h('dt', null, 'Coolant'), h('dd', null, m.coolant.need)),
            m.physical.density === undefined ? null : h('div', null, h('dt', null, 'Density'), h('dd', null, sourced(m.physical.density, (v) => `${v} g/cm³`))),
            m.physical.hardness === undefined ? null : h('div', null, h('dt', null, 'Hardness'), h('dd', null, sourced(m.physical.hardness, (v) => `${v.value} ${v.scale}`))),
            m.physical.kc === undefined ? null : h('div', null, h('dt', null, 'Cutting force kc'), h('dd', null, sourced(m.physical.kc, (v) => `${num(v)} N/mm²`))),
            parent === null || m.forkOf === undefined ? null : h('div', null, h('dt', null, 'Copied from'), h('dd', null, `${parent.name}, version ${m.forkOf.version}`)),
          ),
      banned || m.coolant.reason === '' ? null : h('p', { class: 'fine' }, m.coolant.reason),
      m.behaviour.length === 0 ? null : h('ul', { class: 'behaviour' }, m.behaviour.map((b) => h('li', { key: b.text }, b.text))),
      m.notes === '' ? null : h('p', { class: 'mat-notes' }, m.notes),
    ),
  );
}

function cuttingPane(m: Material, tab: MatTab): ComponentChild {
  return h(
    TabPane,
    { prefix: 'mat', id: 'cutting', current: tab, class: 'tpane insp-scroll' },
    h(
      'section',
      { class: 'insp' },
      m.cutting.length === 0 ? h('p', { class: 'fine' }, 'No cutting data.') : null,
      m.cutting.map((row) =>
        h(
          'div',
          { key: row.toolMaterial, class: 'cut-block' },
          h('h3', { class: 'tan-label' }, `${toolMaterialName(row.toolMaterial)} tools`),
          h(
            'dl',
            { class: 'facts' },
            h('div', null, h('dt', null, 'Surface speed'), h('dd', null, sourced(row.vc, (v) => `${v.min}–${v.max} m/min`))),
            h('div', null, h('dt', null, 'Chip load'), h('dd', null, sourced(row.chipload, (v) => (v.kind === 'factor' ? `${v.min}–${v.max} × diameter` : `${v.points.length}-point curve`)))),
            h('div', null, h('dt', null, 'Hobby frame'), h('dd', null, sourced(row.engagement, (v) => `${v.hobby.ap} × diameter deep, ${v.hobby.ae} × diameter wide`))),
          ),
        ),
      ),
      h(Dismissable, { id: 'library/material-placeholder', label: 'the placeholder values note', inNotes: false }, h('p', { class: 'fine' }, PLACEHOLDER_NOTE)),
    ),
  );
}

function linksPane(m: Material, tab: MatTab, mine: boolean, setError: ErrorSetter): ComponentChild {
  return h(
    TabPane,
    { prefix: 'mat', id: 'links', current: tab, class: 'tpane insp-scroll' },
    h(
      'section',
      { class: 'insp' },
      m.purchase.length === 0 ? (mine ? null : h('p', { class: 'fine' }, 'Copy this material to add links.')) : h('ul', { class: 'purchases' }, m.purchase.map((p, i) => h(PurchaseLine, { p, key: String(i), ...(mine ? { onRemove: () => setError(updateMaterial(m.id, { ...fieldsOf(m), purchase: m.purchase.filter((_, j) => j !== i) })) } : {}) }))),
      mine ? h(AddLink, { onAdd: (p) => updateMaterial(m.id, { ...fieldsOf(m), purchase: [...m.purchase, p] }) }) : null,
    ),
  );
}

function fieldsOf(m: Material): MaterialFields {
  const { id: _id, version: _v, forkOf: _f, ...rest } = m;
  return rest;
}

export function MaterialInspector(props: InspectorProps): ComponentChild {
  const { view } = props;
  const m = view.material;
  const [tab, setTab] = useState<MatTab>('overview');
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const banned = doNotMachine(m);
  const mine = view.source === 'mine';
  const tabs: { id: MatTab; label: string; badge?: string }[] = [{ id: 'overview', label: 'Overview' }];
  if (!banned) tabs.push({ id: 'cutting', label: 'Cutting data' });
  tabs.push({ id: 'links', label: 'Links', ...(m.purchase.length === 0 ? {} : { badge: String(m.purchase.length) }) });
  return h(
    'aside',
    { class: 'inspector tabbed', 'aria-label': 'Selected material', 'data-material': m.id },
    inspectorHeader(props, banned, { confirm, setConfirm, error, setError }),
    h(TabBar<MatTab>, { label: 'Material', prefix: 'mat', variant: 'underline', current: tab, onSelect: setTab, tabs }),
    overviewPane(m, tab, banned),
    banned ? null : cuttingPane(m, tab),
    linksPane(m, tab, mine, setError),
  );
}
