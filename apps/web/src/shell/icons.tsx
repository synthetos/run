import { h, type ComponentChild } from 'preact';

/**
 * Inline SVG icons, built as elements (never markup; Trusted Types). Every
 * icon is decorative: the text next to it carries the meaning.
 */
const svg = (cls: string, children: ComponentChild[], viewBox = '0 0 24 24'): ComponentChild =>
  h('svg', { class: `icon ${cls}`, viewBox, 'aria-hidden': 'true', focusable: 'false' }, children);

/** Sun and moon for the theme toggle (the synthetos.com icons). */
export function SunIcon(): ComponentChild {
  return svg('icon-sun', [
    h('circle', { cx: '12', cy: '12', r: '4' }),
    h('path', { d: 'M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41' }),
  ]);
}

export function MoonIcon(): ComponentChild {
  return svg('icon-moon', [h('path', { d: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z' })]);
}
