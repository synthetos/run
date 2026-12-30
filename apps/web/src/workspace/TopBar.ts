import { h, type ComponentChild } from 'preact';
import type { WorkspaceModel } from './model.ts';
import { Icon } from './icons.ts';
import { BrandLockup } from '../brand/BrandLockup.tsx';
import { THEME_TOGGLE_ATTR } from '../shell/SiteHeader.tsx';
import { AccountMenu, accountMenuProps } from './AccountMenu.tsx';
import { selectedMachine } from './library.ts';
import { LevelSwitch } from './LevelSwitch.tsx';

/** The top bar: brand, breadcrumb, level switch, theme toggle and the account menu. */
export function TopBar(p: { readonly locked: boolean; readonly model: WorkspaceModel | undefined; readonly label: string; readonly onView: (v: string) => void }): ComponentChild {
  const machineName = selectedMachine.value?.name ?? 'Workshop';
  return h(
    'header',
    { class: 'topbar', inert: p.locked },
    h(BrandLockup, null),
    h(
      'nav',
      { class: 'context', 'aria-label': 'Breadcrumb' },
      h('button', { type: 'button', class: 'crumb', title: machineName, onClick: () => p.onView('machines') }, h('span', null, machineName), Icon('chevron', 14)),
      h('span', { class: 'sep', 'aria-hidden': 'true' }, '/'),
      h('span', { class: 'crumb current', 'aria-current': 'page' }, p.label),
    ),
    h(
      'div',
      { class: 'top-actions' },
      h(LevelSwitch, null),
      h('button', { type: 'button', class: 'icon-button quiet theme-toggle', [THEME_TOGGLE_ATTR]: '', 'aria-label': 'Toggle day/night mode', title: 'Toggle day/night mode' }, h('span', { class: 'theme-sun' }, Icon('sun', 18)), h('span', { class: 'theme-moon' }, Icon('moon', 18))),
      h(AccountMenu, accountMenuProps(p.model)),
    ),
  );
}
