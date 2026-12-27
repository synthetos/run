import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { ContextHelp } from '../../shell/ContextHelp.tsx';
import { dialectOf, motorFor, plainValue, setDraft, settingsOf, tinygV8 } from '../boardFacts.ts';
import { Icon } from '../icons.ts';
import { machineStore, selectedMachine, updateMachine, type AxisProfile, type MachineProfile } from '../library.ts';
import { connected, type LiveView, type WorkspaceModel } from '../model.ts';
import { guidedAxes } from '../settings/GuidedSettings.tsx';
import { editBlocked, writableKey } from '../settings/editGate.ts';
import { num } from '../status.ts';
import { mappingRows, nOf, rowDiff, type AxisId, type Diff, type MappingRow, type Settings } from './mappingRows.ts';

const DIFF_TEXT: Readonly<Record<Diff, string>> = { same: 'Same', differs: 'Differs', unset: 'Not set', unread: 'Unknown' };

function profileEditor(mine: MachineProfile, axis: AxisId, rows: readonly MappingRow[]) {
  const update = (patch: Partial<MachineProfile>): void => void updateMachine(mine.id, patch);
  const setField = (r: MappingRow, v: number | undefined): void => {
    if (r.field === null) return;
    if (r.field === 'travel') {
      if (v !== undefined && axis !== 'a') update({ travel: { ...mine.travel, [axis]: v } });
      return;
    }
    const ax = { ...(mine.axes?.[axis] ?? {}) } as Record<string, number | undefined>;
    if (v === undefined) delete ax[r.field];
    else ax[r.field] = v;
    update({ axes: { ...(mine.axes ?? {}), [axis]: ax as AxisProfile } });
  };
  const fill = (): void => {
    const ax: Record<string, number> = {};
    for (const r of rows) if (r.field !== null && r.field !== 'travel' && r.board !== undefined) ax[r.field] = r.board;
    update({ axes: { ...(mine.axes ?? {}), [axis]: ax as AxisProfile } });
  };
  return { setField, fill };
}

function compareProfile(mine: MachineProfile, settings: Settings, dialect: string | null) {
  const allAxes = guidedAxes(mine, settings);
  const proposals = allAxes.flatMap((a) => mappingRows(mine, a, settings, dialect).filter((r) => (r.key !== null || r.field === 'travel') && rowDiff(r) === 'differs').map((r) => ({ axis: a, r })));
  const st = nOf(settings, 'st');
  const stDiff = mine.switchType === undefined ? 'unset' : st === undefined ? 'unread' : mine.switchType === st ? 'same' : 'differs';
  if (stDiff === 'differs') proposals.push({ axis: 'x', r: { id: 'st', label: 'Switch type', keyText: 'st', key: 'st', unit: '', profile: mine.switchType, board: st, boardText: plainValue('st', st, dialect) ?? '', field: null } });
  return { allAxes, proposals, st, stDiff } as const;
}

type Comparison = ReturnType<typeof compareProfile>;

function pendingChanges(proposals: Comparison['proposals'], settings: Settings, dialect: string | null) {
  // Profile values as pending setting changes: the mapped key, or for travel the max end (tm = tn + travel).
  return proposals.flatMap(({ axis: a, r }): { key: string; value: number }[] => {
    if (typeof r.profile !== 'number') return [];
    if (r.field === 'travel') {
      const tn = nOf(settings, `${a}tn`);
      return tn === undefined ? [] : [{ key: `${a}tm`, value: tn + r.profile }];
    }
    return r.key === null ? [] : [{ key: r.key, value: r.profile }];
  }).filter((x) => writableKey(x.key, dialect));
}

function mappingTable({ mine, rows, dialect, comparison, setField }: {
  mine: MachineProfile;
  rows: readonly MappingRow[];
  dialect: string | null;
  comparison: Comparison;
  setField: ReturnType<typeof profileEditor>['setField'];
}): ComponentChild {
  const { st, stDiff } = comparison;
  return h(
    'div',
    { class: 'tool-table-wrap' },
    h(
      'table',
      { class: 'cfg-table map-table', 'data-region': 'tinyg-mapping' },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Profile field'), h('th', { scope: 'col' }, 'Your profile'), h('th', { scope: 'col' }, 'TinyG key'), h('th', { scope: 'col' }, 'On the board'), h('th', { scope: 'col' }, 'Difference'))),
      h(
        'tbody',
        null,
        rows.map((r) => {
          const d = rowDiff(r);
          return h(
            'tr',
            { key: r.id, class: r.derived === true ? 'derived' : undefined, 'data-map': r.id },
            h('th', { scope: 'row' }, r.label),
            h(
              'td',
              null,
              r.derived === true
                ? h('span', { class: 'mono' }, r.profile === undefined ? 'Not set' : num(r.profile, 3))
                : r.options !== undefined
                  ? h('span', { class: 'select-wrap' }, h('select', { 'aria-label': `${r.label}, your profile`, value: r.profile === undefined ? '' : String(r.profile), onChange: (e: Event) => { const v = (e.currentTarget as HTMLSelectElement).value; setField(r, v === '' ? undefined : Number(v)); } }, h('option', { value: '' }, 'Not set'), r.options.map((o) => h('option', { value: String(o.value), key: o.value }, o.label))))
                  : h('span', { class: 'unit-input' }, h('input', { type: 'number', step: 'any', min: 0, 'aria-label': `${r.label}, your profile`, placeholder: 'Not set', value: r.profile ?? '', onChange: (e: Event) => { const v = Number.parseFloat((e.currentTarget as HTMLInputElement).value); setField(r, Number.isFinite(v) && v >= 0 ? v : undefined); } }), r.unit === '' ? null : h('i', null, r.unit)),
            ),
            h('td', null, h('code', { class: 'tinyg-key' }, r.keyText)),
            h('td', { class: r.board === undefined ? 'muted' : undefined }, r.boardText),
            h('td', null, h('span', { class: `diff-badge diff-${d}` }, d === 'same' ? Icon('check', 12) : d === 'differs' ? Icon('warning', 12) : null, DIFF_TEXT[d])),
          );
        }),
        h(
          'tr',
          { class: 'global', 'data-map': 'st' },
          h('th', { scope: 'row' }, 'Switch type (all inputs)'),
          h('td', null, h('span', { class: 'select-wrap' }, h('select', { 'aria-label': 'Switch type, your profile', value: mine.switchType === undefined ? '' : String(mine.switchType), onChange: (e: Event) => { const v = (e.currentTarget as HTMLSelectElement).value; const { switchType: _drop, ...rest } = mine; machineStore.set(machineStore.value.value.map((m) => (m.id === mine.id ? { ...(v === '' ? rest : { ...rest, switchType: Number(v) }), revision: (m.revision ?? 1) + 1 } : m))); } }, h('option', { value: '' }, 'Not set'), h('option', { value: '0' }, 'normally open'), h('option', { value: '1' }, 'normally closed')))),
          h('td', null, h('code', { class: 'tinyg-key' }, 'st')),
          h('td', { class: st === undefined ? 'muted' : undefined }, plainValue('st', st, dialect) ?? 'Not read'),
          h('td', null, h('span', { class: `diff-badge diff-${stDiff}` }, DIFF_TEXT[stDiff])),
        ),
      ),
    ),
  );
}

function proposedDraft({ proposals, staged, axis, settings, on, blocked, stagedCount, setStagedCount }: {
  proposals: Comparison['proposals'];
  staged: ReturnType<typeof pendingChanges>;
  axis: AxisId;
  settings: Settings;
  on: boolean;
  blocked: string | null;
  stagedCount: number | null;
  setStagedCount: (count: number) => void;
}): ComponentChild {
  return h(
    'aside',
    { class: 'inspector', 'aria-label': 'Proposed draft' },
    h(
      'section',
      { class: 'insp', 'data-region': 'machine-draft' },
      h('header', null, h('h2', null, 'Proposed draft'), h('span', { class: 'tag' }, `${proposals.length} ${proposals.length === 1 ? 'change' : 'changes'}`)),
      proposals.length === 0
        ? h('p', { class: 'fine' }, on ? 'Your profile and the board agree wherever both are set.' : 'Connect a board to compare it with your profile.')
        : h('ul', { class: 'draft-list' }, proposals.map(({ r }) => h('li', { key: r.keyText }, h('span', null, r.label), h('span', { class: 'old' }, r.board === undefined ? 'Unknown' : String(Number(r.board.toFixed(4)))), Icon('chevron', 12), h('strong', { class: 'new' }, String(Number((r.profile as number).toFixed(4))))))),
      h(
        'button',
        {
          type: 'button',
          class: 'small',
          'data-action': 'stage-profile',
          disabled: blocked !== null || staged.length === 0,
          title: blocked ?? 'Add these values to the pending changes in the Board view',
          onClick: () => {
            for (const x of staged) setDraft(x.key, x.value);
            setStagedCount(staged.length);
          },
        },
        'Add to pending changes',
      ),
      h('p', { class: 'fine', 'data-staged': stagedCount === null ? '' : String(stagedCount) }, stagedCount !== null ? `${stagedCount} ${stagedCount === 1 ? 'change was' : 'changes were'} added. Review and apply them in Board → Pending changes.` : (blocked ?? 'Review and apply these changes in Board → Pending changes.')),
    ),
    h(
      'section',
      { class: 'insp' },
      h(ContextHelp, { id: 'machine-axis-mapping-help', label: 'How the axis maps' }, (() => {
        const { motor, assumed } = motorFor(settings, axis);
        const board = tinygV8();
        return motor === null ? `No motor drives ${axis.toUpperCase()} on this board.` : `${axis.toUpperCase()} is driven by motor ${motor}${assumed ? ' (the factory order, until the board is read)' : ' (reported by the board)'}. Steps per mm = 360 ÷ step angle × microsteps ÷ travel per revolution.${board === null ? '' : ` This board supports ${board.motors.microsteps.value.join(', ')} microsteps.`}`;
      })()),
    ),
  );
}

export function TinygMapping({ model }: { readonly model: WorkspaceModel | null }): ComponentChild {
  const mine = selectedMachine.value;
  const view: LiveView | null = model?.live.value ?? null;
  const [pickedAxis, setAxis] = useState<AxisId>('x');
  const [stagedCount, setStagedCount] = useState<number | null>(null);
  if (mine === null) return h('div', { class: 'scroll-region' }, h('p', { class: 'board-empty' }, 'Create a machine profile to compare settings.'));
  const settings = settingsOf(view);
  const dialect = dialectOf(view);
  const axis = guidedAxes(mine, settings).includes(pickedAxis) ? pickedAxis : 'x';
  const rows = mappingRows(mine, axis, settings, dialect);
  const { setField, fill } = profileEditor(mine, axis, rows);
  const comparison = compareProfile(mine, settings, dialect);
  const { allAxes, proposals } = comparison;
  const on = view !== null && connected(view);
  const staged = pendingChanges(proposals, settings, dialect);
  const blocked = editBlocked(view);
  return h(
    'div',
    { class: 'configure-grid' },
    h(
      'div',
      { class: 'list-panel' },
      h(
        'div',
        { class: 'panel-title' },
        h('h2', null, `${mine.name} → TinyG`),
        h('div', { class: 'cfg-actions' }, h('div', { class: 'seg', role: 'group', 'aria-label': 'Axis' }, allAxes.map((a) => h('button', { type: 'button', key: a, class: axis === a ? 'selected' : undefined, 'aria-pressed': axis === a ? 'true' : 'false', 'data-axis-pick': a, onClick: () => setAxis(a) }, a.toUpperCase()))), h('button', { type: 'button', class: 'small', 'data-action': 'fill-from-board', disabled: !on || rows.every((r) => r.board === undefined), onClick: fill }, 'Fill from the board')),
      ),
      mappingTable({ mine, rows, dialect, comparison, setField }),
    ),
    proposedDraft({ proposals, staged, axis, settings, on, blocked, stagedCount, setStagedCount }),
  );
}
