import { librarySavedText } from '../cloud/librarySync.ts';
import { toolMaterialLabel as toolMaterialName } from '../tools/labels.ts';
import { PurchaseLine, AddLink } from './PurchaseLinks.ts';
/**
 * The Tools and Materials views (MACHINING_ASSISTANT §2, §3, §8) on
 * `@synthetos/library` records: the tool library with descriptions, notes
 * and purchase links, and the material library (built-in and mine) with its
 * safety notes and a full create/edit form for my own materials.
 *
 * Every placeholder number is shown with its placeholder flag; numbers people
 * type in are recorded as their own (`userValue`). Links people add go
 * through `safeExternalLink` (http(s) only) and render as plain external
 * links: a new tab, `rel="noopener noreferrer nofollow"`, never fetched. The
 * Synthetos store is mocked and labelled.
 *
 * Tools live in software, in this library: TinyG has no firmware tool table
 * and none is shown. (g2core may get one later; `Tool.firmwareSlot` keeps the
 * shape for that, unused here.)
 */
import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { isPlaceholder, MATERIAL_FAMILIES, type CoolantNeed, type Sourced } from '@synthetos/library';
import { MaterialForm } from './MaterialForm.ts';
export { fieldsFromForm, materialFormOf, type MaterialFormState } from './materialFormState.ts';
import {
  allMaterials,
  createMaterial,
  deleteMaterial,
  doNotMachine,
  FAMILIES,
  FAMILY_COLOR,
  forkMaterial,
  material,
  materialView,
  myMaterialCount,
  myMaterialStore,
  NOT_OFFERED,
  updateMaterial,
  type Material,
  type MaterialFields,
  type MaterialView,
  type Tool,
} from '../library.ts';
import { Icon } from '../icons.ts';
import { num } from '../status.ts';
import { TabBar, TabPane } from '../ui.ts';
import { ToolDrawing } from '../toolDrawing/ToolDrawing.ts';
import { Dismissable } from '../notes/Dismissable.ts';

export const PLACEHOLDER_NOTE = 'Placeholder values: not yet sourced. They show the shape of the data, not machining advice.';

/** A sourced number with its placeholder flag, never a bare number. */
function sourced<T>(v: Sourced<T>, show: (value: T) => string): ComponentChild {
  return h('span', { class: 'sourced' }, show(v.value), isPlaceholder(v) ? h('span', { class: 'tag mock', title: v.note ?? 'Placeholder value: no cited source yet.' }, 'Placeholder') : null);
}

// ---------------------------------------------------------------- links

export { PurchaseLine, AddLink } from './PurchaseLinks.ts';
// ---------------------------------------------------------------- tools

/** The tool's side view at icon size: the same drawing code as the editor's (toolDrawing/ToolDrawing.ts). */
export function ToolArt({ tool }: { readonly tool: Tool; readonly large?: boolean }): ComponentChild {
  return h(ToolDrawing, { tool, thumb: true });
}

export { ToolsView } from './tools/ToolsView.ts';

// ---------------------------------------------------------------- materials

function swatch(m: Material): ComponentChild {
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
function MaterialFlags({ m }: { readonly m: Material }): ComponentChild {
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

function MaterialInspector({ view, onSelect, onEdit }: { readonly view: MaterialView; readonly onSelect: (id: string) => void; readonly onEdit: (id: string) => void }): ComponentChild {
  const m = view.material;
  const [tab, setTab] = useState<MatTab>('overview');
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const banned = doNotMachine(m);
  const parent = m.forkOf === undefined ? null : material(m.forkOf.id);
  const mine = view.source === 'mine';
  const tabs: { id: MatTab; label: string; badge?: string }[] = [{ id: 'overview', label: 'Overview' }];
  if (!banned) tabs.push({ id: 'cutting', label: 'Cutting data' });
  tabs.push({ id: 'links', label: 'Links', ...(m.purchase.length === 0 ? {} : { badge: String(m.purchase.length) }) });
  return h(
    'aside',
    { class: 'inspector tabbed', 'aria-label': 'Selected material', 'data-material': m.id },
    h(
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
    ),
    h(TabBar<MatTab>, { label: 'Material', prefix: 'mat', variant: 'underline', current: tab, onSelect: setTab, tabs }),
    h(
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
    ),
    banned
      ? null
      : h(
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
        ),
    h(
      TabPane,
      { prefix: 'mat', id: 'links', current: tab, class: 'tpane insp-scroll' },
      h(
        'section',
        { class: 'insp' },
        m.purchase.length === 0 ? (mine ? null : h('p', { class: 'fine' }, 'Copy this material to add links.')) : h('ul', { class: 'purchases' }, m.purchase.map((p, i) => h(PurchaseLine, { p, key: String(i), ...(mine ? { onRemove: () => setError(updateMaterial(m.id, { ...fieldsOf(m), purchase: m.purchase.filter((_, j) => j !== i) })) } : {}) }))),
        mine ? h(AddLink, { onAdd: (p) => updateMaterial(m.id, { ...fieldsOf(m), purchase: [...m.purchase, p] }) }) : null,
      ),
    ),
  );
}

function fieldsOf(m: Material): MaterialFields {
  const { id: _id, version: _v, forkOf: _f, ...rest } = m;
  return rest;
}

export function MaterialsView(): ComponentChild {
  const list = allMaterials.value;
  const [filter, setFilter] = useState<'all' | 'builtin' | 'mine'>('all');
  const [selected, setSelected] = useState<string>(list[0]?.material.id ?? '');
  const [form, setForm] = useState<{ readonly mode: 'new' } | { readonly mode: 'edit'; readonly id: string } | null>(null);
  const shown = list.filter((m) => filter === 'all' || m.source === filter);
  const current = materialView(selected) ?? shown[0] ?? null;
  const families = MATERIAL_FAMILIES.filter((f) => shown.some((m) => m.material.family === f));
  const editing = form?.mode === 'edit' ? materialView(form.id) : null;
  return h(
    'div',
    { class: 'materials-view' },
    h(
      'div',
      { class: 'view-head' },
      h('div', { class: 'title-block' }, h('h1', null, 'Materials')),
      h('div', { class: 'view-actions' }, h('button', { type: 'button', class: 'primary', 'data-action': 'new-material', onClick: () => setForm({ mode: 'new' }) }, Icon('plus', 15), 'New material')),
    ),
    h(
      'div',
      { class: 'workspace-grid tools-grid' },
      h(
        'div',
        { class: 'list-panel' },
        h(
          'div',
          { class: 'filter-row', role: 'group', 'aria-label': 'Filter materials' },
          (
            [
              ['all', 'All'],
              ['builtin', 'Built-in'],
              ['mine', `Mine (${myMaterialCount.value})`],
            ] as const
          ).map(([id, label]) => h('button', { type: 'button', key: id, class: `chip${filter === id ? ' selected' : ''}`, 'aria-pressed': filter === id ? 'true' : 'false', onClick: () => setFilter(id) }, label)),
          h('span', { class: 'sync-line' }, librarySavedText(myMaterialStore.saved.value)),
        ),
        h(
          'div',
          { tabindex: 0, class: 'tool-table-wrap' },
          h(
            'table',
            { class: 'mat-table' },
            h('thead', null, h('tr', null, h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Swatch')), h('th', { scope: 'col' }, 'Material'), h('th', { scope: 'col' }, 'Grade'), h('th', { scope: 'col' }, 'Safety and coolant'), h('th', { scope: 'col' }, 'Source'))),
            families.map((f) =>
              h(
                'tbody',
                { key: f },
                h('tr', { class: 'family-row' }, h('th', { scope: 'rowgroup', colSpan: 5 }, FAMILIES[f])),
                shown
                  .filter((v) => v.material.family === f)
                  .map((v) => {
                    const m = v.material;
                    const on = current?.material.id === m.id;
                    return h(
                      'tr',
                      { key: m.id, 'aria-selected': on ? 'true' : 'false', onClick: () => setSelected(m.id) },
                      h('td', { class: 'sw' }, swatch(m)),
                      h('td', null, h('button', { type: 'button', class: 'material-row row-link', 'aria-pressed': on ? 'true' : 'false', onClick: () => setSelected(m.id) }, m.name)),
                      h('td', { class: 'grade' }, m.grade),
                      h('td', null, h(MaterialFlags, { m })),
                      h('td', null, h('span', { class: `tag${v.source === 'mine' ? ' ok' : ''}` }, v.source === 'mine' ? 'Mine' : 'Built-in')),
                    );
                  }),
              ),
            ),
          ),
          h('p', { class: 'fine pad mat-foot' }, NOT_OFFERED),
        ),
      ),
      current === null ? h('aside', { class: 'inspector' }) : h(MaterialInspector, { view: current, onSelect: setSelected, onEdit: (id) => setForm({ mode: 'edit', id }), key: current.material.id }),
    ),
    form === null
      ? null
      : h(MaterialForm, {
          key: form.mode === 'edit' ? form.id : 'new',
          initial: editing?.material ?? null,
          onClose: () => setForm(null),
          onSave: (fields) => {
            if (form.mode === 'edit') {
              const refused = updateMaterial(form.id, fields);
              if (refused === null) setForm(null);
              return refused;
            }
            const made = createMaterial(fields);
            if ('error' in made) return made.error;
            setSelected(made.id);
            setFilter('all');
            setForm(null);
            return null;
          },
        }),
  );
}
