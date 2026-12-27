import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { librarySavedLine } from '../cloud/SyncNotice.ts';
import { Icon } from '../icons.ts';
import { MATERIAL_FAMILIES } from '@synthetos/library';
import { allMaterials, createMaterial, FAMILIES, materialView, myMaterialCount, myMaterialStore, ownMaterialStore, NOT_OFFERED, updateMaterial, type MaterialView } from '../library.ts';
import { MaterialForm } from './MaterialForm.ts';
import { MaterialFlags, MaterialInspector, swatch } from './MaterialInspector.ts';

function materialTable(shown: readonly MaterialView[], current: MaterialView | null, setSelected: (id: string) => void): ComponentChild {
  const families = MATERIAL_FAMILIES.filter((f) => shown.some((m) => m.material.family === f));
  return h(
    'div',
    { tabindex: 0, role: 'region', 'aria-label': 'Material list', class: 'tool-table-wrap' },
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
  );
}

export function MaterialsView(): ComponentChild {
  const list = allMaterials.value;
  const [filter, setFilter] = useState<'all' | 'builtin' | 'mine'>('all');
  const [selected, setSelected] = useState<string>(list[0]?.material.id ?? '');
  const [form, setForm] = useState<{ readonly mode: 'new' } | { readonly mode: 'edit'; readonly id: string } | null>(null);
  const shown = list.filter((m) => filter === 'all' || m.source === filter);
  const current = shown.find(v => v.material.id === selected) ?? shown[0] ?? null;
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
        { class: 'list-panel', style: current === null ? { gridColumn: '1 / -1' } : undefined },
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
          h('span', { class: 'sync-line', role: 'status' }, librarySavedLine(myMaterialStore.saved.value && ownMaterialStore.saved.value)),
        ),
        shown.length === 0
          ? h('div', { class: 'pad' },
              h('p', { role: 'status' }, 'No materials of your own yet. Choose New material or copy a built-in material.'),
              h('p', { class: 'fine mat-foot' }, NOT_OFFERED))
          : materialTable(shown, current, setSelected),
      ),
      current === null ? null : h(MaterialInspector, { view: current, onSelect: (id) => { if (filter === 'builtin') setFilter('mine'); setSelected(id); }, onEdit: (id) => setForm({ mode: 'edit', id }), key: current.material.id }),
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
