import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';

const titles = { overview: 'Overview', files: 'Files', setup: 'Setup', notes: 'Notes and links' };
type Tab = keyof typeof titles;
const order = Object.keys(titles) as Tab[];
// Like the selected project, remember this only for the lifetime of the page.
const selected = new Map<string, Tab>();

export function useProjectTab(id: string) {
  const [active, setActive] = useState<Tab>(selected.get(id) ?? 'overview');
  function choose(tab: Tab): void {
    selected.set(id, tab);
    setActive(tab);
  }
  return { active, choose };
}

export function ProjectTabs({ tab, count, panels }: {
  readonly tab: ReturnType<typeof useProjectTab>;
  readonly count: number;
  readonly panels: Record<Tab, ComponentChild>;
}): ComponentChild {
  const { active, choose } = tab;
  function move(event: KeyboardEvent, index: number): void {
    let next: number;
    switch (event.key) {
      case 'Home': next = 0; break;
      case 'End': next = order.length - 1; break;
      case 'ArrowLeft': next = (index + order.length - 1) % order.length; break;
      case 'ArrowRight': next = (index + 1) % order.length; break;
      default: return;
    }
    event.preventDefault();
    choose(order[next]!);
    (event.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLButtonElement>('[role=tab]')[next]?.focus();
  }
  return h('div', { class: 'project-tabs' },
    h('div', { role: 'tablist', 'aria-labelledby': 'project-name', class: 'project-tablist' },
      order.map((tab, index) => h('button', {
        key: tab, type: 'button', role: 'tab', id: 'project-tab-' + tab, 'data-project-tab': tab,
        'aria-selected': active === tab, 'aria-controls': 'project-panel-' + tab,
        tabIndex: active === tab ? 0 : -1,
        onClick: () => choose(tab), onKeyDown: (event: KeyboardEvent) => move(event, index),
      }, titles[tab], tab === 'files' ? h('small', null, count) : null))),
    order.map(tab => h('section', {
      key: tab, role: 'tabpanel', id: 'project-panel-' + tab,
      'aria-labelledby': 'project-tab-' + tab, hidden: active !== tab,
    }, panels[tab])));
}
