import { h, type ComponentChild } from 'preact';
import { Icon } from '../workspace/icons.ts';

/** Same-tab navigation would leave the connected machine's controls. */
export function ManageSessions({ live, menu = false }: { live: boolean; menu?: boolean }): ComponentChild {
  const props = { 'data-action': 'manage-sessions', role: menu ? 'menuitem' : undefined };
  const icon = menu ? Icon('external', 15) : null;
  return live
    ? h('button', { ...props, class: menu ? 'menu-item' : 'small', type: 'button', disabled: true, title: 'Disconnect the machine before managing sessions.' }, icon, 'Manage sessions')
    : h('a', { ...props, class: menu ? 'menu-item' : 'button small', href: '/auth/sessions' }, icon, 'Manage sessions');
}
