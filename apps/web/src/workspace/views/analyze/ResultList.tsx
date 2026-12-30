import { h, type ComponentChild } from 'preact';
import { useLayoutEffect, useState } from 'preact/hooks';
import { programReport } from '../../analysisState.ts';
import { Mark } from './Mark.tsx';

interface ResultItem {
  readonly id: string;
  readonly blocker?: boolean;
  readonly label: string;
  readonly card: (current: boolean) => ComponentChild;
}

/** Long lists use numbered buttons with the title on hover and in the accessible name. */
export function ResultList({ items, name, list }: { items: readonly ResultItem[]; name: string; list: string }): ComponentChild {
  const [selected, select] = useState(0);
  const report = programReport.value;
  useLayoutEffect(() => select(0), [report]);
  // By position, not id: two results may share an id, and the second must stay reachable.
  const current = items[selected] ?? items[0];
  const numbered = items.length > 3;
  return h('div', null,
    items.length > 1 && h('div', { class: 'result-choices', role: 'group', 'aria-label': name },
      items.map((item, index) => h('button', {
        title: numbered ? item.label : undefined,
        'aria-label': item.blocker ? `Must fix ${item.label}` : numbered ? `${index + 1}. ${item.label}` : undefined,
        key: index, class: item.blocker ? 'small must-fix' : 'small', type: 'button', 'aria-pressed': item === current, onClick: () => select(index),
      }, item.blocker && h(Mark, { kind: 'stop' }), numbered ? index + 1 : item.label))),
    h('ul', { class: list }, items.map(item => item.card(item === current))));
}
