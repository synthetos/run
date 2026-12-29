import { librarySavedLine } from '../../cloud/SyncNotice.tsx';
import { toolMaterialLabel, toolCoatingLabel } from '../../tools/labels.ts';
import { h, type ComponentChild } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { type ToolEntry, toolStore, toolsByNumber, TOOL_KINDS } from '../../library.ts';
import { personalTools } from '../../libraryBackup.ts';
import { freeToolNumber } from '../../tools/freeNumber.ts';
import { toolFocus } from '../../toolNumbers.ts';
import { toolDisplayName } from '../../tools/displayName.ts';
import { formatLength } from '../../tools/units.ts';
import { toolUnits } from '../../tools/preferences.ts';
import { ToolDrawing } from '../../toolDrawing/ToolDrawing.ts';
import { ToolModal } from './ToolModal.ts';
function matchesTool({ tool }: ToolEntry, filter: string, term: string): boolean {
  if (filter !== 'all' && tool.type !== filter) return false;
  return !term || toolDisplayName(tool).toLowerCase().includes(term) || (tool.partNumber ?? '').toLowerCase().includes(term);
}

export function ToolsView(): ComponentChild {
  const tools = toolStore.value.value;
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  // Keep the entry that opened the dialog so a refresh cannot advance the draft's base.
  const [current, setSelected] = useState<ToolEntry | null>(null);
  const [adding, setAdding] = useState<number | null>(null);
  const focus = toolFocus.value;
  useEffect(() => {
    if (focus === null) return;
    setFilter('all'); setQuery('');
    const existing = tools.find(t => typeof focus === 'number' ? t.number === focus : t.tool.id === focus);
    setSelected(existing ?? null);
    setAdding(!existing && typeof focus === 'number' ? focus : null);
    toolFocus.value = null;
  }, [focus]);
  const shown = toolsByNumber(tools.filter(t => matchesTool(t, filter, term)));
  const personal = new Set(personalTools(shown));
  const unit = toolUnits.value.value;
  return h('div', { class: 'tools-view' },
    h('div', { class: 'view-head' }, h('div', { class: 'title-block' }, h('h1', null, 'Tool library')), h('div', { class: 'view-actions' }, h('button', { type: 'button', class: 'primary', 'data-action': 'add-tool', onClick: () => setAdding(freeToolNumber(tools)) }, 'Add a tool'))),
    h('div', { class: 'list-panel' }, h('div', { class: 'filter-row', role: 'group', 'aria-label': 'Filter tools' },
      h('input', { type: 'search', 'aria-label': 'Search my tools', placeholder: 'Name or part number', value: query,
        onInput: (event: Event) => setQuery((event.currentTarget as HTMLInputElement).value) }),
      ...[['all', 'All'], ['flat', 'End mills'], ['ball', 'Ball nose'], ['v-bit', 'V-bits'], ['drill', 'Drills'], ['o-flute', 'O-flutes']].map(([id, label]) => h('button', { type: 'button', class: `chip${filter === id ? ' selected' : ''}`, 'aria-pressed': filter === id, onClick: () => setFilter(id ?? 'all') }, label)), h('span', { class: 'sync-line' }, librarySavedLine(toolStore.saved.value))),
      shown.length === 0 ? h('p', { class: 'pad', role: 'status' }, tools.length === 0
        ? 'No tools yet. Choose Add a tool.'
        : term ? 'No matching tools. Try another search or clear the search field.'
        : 'No tools in this group. Choose All to see your tools.') :
      h('div', { class: 'tool-table-wrap' }, h('table', { class: 'tool-table' }, h('thead', null, h('tr', null, ...['Drawing', 'Tool', 'Diameter', 'Flutes', 'Material', 'Notes'].map(label => h('th', { scope: 'col' }, label)))),
        h('tbody', null, shown.map(e => h('tr', { key: e.tool.id, tabindex: -1, 'aria-selected': current?.tool.id === e.tool.id, 'data-tool-row': e.number, onClick: () => setSelected(e), onKeyDown: (event: KeyboardEvent) => { if (event.target === event.currentTarget && event.key === 'Enter') setSelected(e); } },
          h('td', { class: 't-art' }, h(ToolDrawing, { tool: e.tool, thumb: true })),
          h('td', null, h('button', { type: 'button', class: 'row-link', 'aria-haspopup': 'dialog', onClick: () => setSelected(e) }, h('strong', null, `T${e.number} · ${toolDisplayName(e.tool)}`)), h('small', null, TOOL_KINDS[e.tool.type], personal.has(e) ? null : ' · Built-in')),
          h('td', { class: 'num' }, `${formatLength(e.tool.geometry.diameter, unit)} ${unit}`), h('td', null, String(e.tool.geometry.flutes)), h('td', null, `${toolMaterialLabel(e.tool.toolMaterial)}${e.tool.coating === 'uncoated' ? '' : ` · ${toolCoatingLabel(e.tool.coating)}`}`), h('td', { class: 'used' }, e.tool.notes || 'No notes'))))))),
    adding !== null || current !== null ? h(ToolModal, {
      key: current?.tool.id ?? 'new', entry: current, ...(adding === null ? {} : { initialNumber: adding }),
      onClose: () => { setAdding(null); setSelected(null); },
    }) : null,
  );
}
