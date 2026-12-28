import { h, type ComponentChild } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Pager, pageOf, usePageSize } from '../../paging.tsx';
import { programReport } from '../../analysisState.ts';

export function useResultGrid(): boolean {
  const [grid, setGrid] = useState(false);
  useLayoutEffect(() => {
    if (typeof matchMedia === 'undefined') return;
    const media = matchMedia('(min-width: 1200px) and (min-height: 760px)');
    const update = () => setGrid(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return grid;
}

/** A single dense section or two short explanations per page. Stacked layouts keep the full list. */
export function Explanations({ rows, name }: { rows: ComponentChild[]; name: string }): ComponentChild {
  const [page, change] = useState(0);
  const part = pageOf(rows, page, useResultGrid() ? (name === 'regions' ? 1 : 2) : Infinity);
  return h('div', null, h('ul', { class: 'rows' }, part.items),
    part.pages > 1 && h(Pager, { name, page: part.page, pages: part.pages, onPage: change }));
}

interface ResultItem {
  readonly id: string;
  readonly label: string;
  readonly card: (current: boolean) => ComponentChild;
}

/** Long lists use numbered buttons with the title on hover and in the accessible name. */
export function ResultList({ items, name, list }: { items: readonly ResultItem[]; name: string; list: string }): ComponentChild {
  const box = useRef<HTMLDivElement>(null);
  // Numbered selectors fit eight buttons per row. Taller workspaces can fit a second row.
  const size = Math.min(items.length, usePageSize(box, 34) * 8);
  const [selected, select] = useState<string | null>(null);
  const report = programReport.value;
  useLayoutEffect(() => select(null), [report]);
  const index = Math.max(0, items.findIndex(item => item.id === selected));
  const part = pageOf(items, Math.floor(index / size), size);
  const current = items[index];
  const numbered = items.length > 3;
  return h('div', null,
    h('div', { class: 'result-choices', ref: box, hidden: items.length < 2, role: 'group', 'aria-label': name,
      'data-many': items.length > 8 },
      part.items.map((item, offset) => {
        const i = part.page * size + offset;
        return h('button', {
          'data-index': i,
          title: item.label,
          'aria-label': numbered ? `${i + 1}. ${item.label}` : undefined,
          key: item.id, class: 'small', type: 'button', 'aria-pressed': item === current, onClick: () => select(item.id),
        }, numbered ? i + 1 : item.label);
      })),
    part.pages > 1 && h(Pager, { name: list, page: part.page, pages: part.pages, onPage: p => select(items[p * size]!.id) }),
    h('ul', { class: list }, items.map(item => item.card(item === current))));
}
