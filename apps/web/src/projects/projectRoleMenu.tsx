import { h, type ComponentChild } from 'preact';
import { useRef } from 'preact/hooks';
import { Icon } from '../workspace/icons.ts';
import type { ProjectFile } from './store.ts';
import { JOB_ROLE_LABEL, rolesFor, type JobRole } from './useInJob.ts';

export function UseInJob({ file, use }: { file: ProjectFile; use(role: JobRole): void }): ComponentChild {
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  function show() {
    const button = trigger.current;
    const menu = popup.current;
    if (!button || !menu) return;
    if (menu.matches(':popover-open')) return menu.hidePopover();
    const rect = button.getBoundingClientRect();
    menu.style.top = rect.bottom + 4 + 'px';
    menu.style.right = Math.max(8, window.innerWidth - rect.right) + 'px';
    menu.style.maxHeight = Math.max(0, window.innerHeight - rect.bottom - 12) + 'px';
    menu.showPopover();
    menu.querySelector('button')?.focus({ preventScroll: true });
  }
  return h('span', { class: 'use-menu' },
    h('button', { ref: trigger, type: 'button', class: 'small', 'data-action': 'project-use-in-job',
      'aria-haspopup': 'menu', 'aria-expanded': 'false', onClick: show }, 'Use in Job', Icon('chevron', 12)),
    h('div', { ref: popup, popover: 'auto', class: 'account-menu use-menu-list', role: 'menu',
      'aria-label': `Use ${file.name} in the job as`,
      onToggle: (event: Event) => trigger.current?.setAttribute('aria-expanded', String((event.currentTarget as HTMLElement).matches(':popover-open'))),
    }, rolesFor(file).map(role => h('button', {
      type: 'button', key: role, class: 'menu-item', role: 'menuitem', 'data-use-as': role,
      onClick: () => { popup.current?.hidePopover(); use(role); },
    }, JOB_ROLE_LABEL[role]))));
}
