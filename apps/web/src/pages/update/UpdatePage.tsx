import { h, type ComponentChild } from 'preact';
import type { BuildInfo } from '../../build-info/buildInfo.ts';
import { OUTBOUND } from '../outbound.ts';
import { RunWordmark } from '../../brand/RunWordmark.tsx';
import { HEADER_WORDMARK_HEIGHT, THEME_TOGGLE_ATTR } from '../../shell/SiteHeader.tsx';
import { MoonIcon, SunIcon } from '../../shell/icons.tsx';

/** The site lockup without a link: this page has no workspace navigation. */
function Lockup(): ComponentChild {
  return h('span', { class: 'brand', 'aria-label': 'Synthetos Run' },
    h('span', { class: 'brand-mark', 'aria-hidden': 'true' }),
    h('span', { class: 'brand-name' }, 'Synthetos'),
    h('span', { class: 'brand-app' }, h(RunWordmark, { height: HEADER_WORDMARK_HEIGHT, label: 'Run' })));
}

/** Separate firmware page: never mounts the workspace shell. The board and its Disconnect fill #update-board. */
export function UpdatePage(_props: { readonly build: BuildInfo }): ComponentChild {
  return h('div', { class: 'page update-shell' },
    h('header', { class: 'site-header update-top' },
      h('div', { class: 'site-header-inner' },
        h(Lockup, null),
        h('div', { id: 'update-board', class: 'update-board' }),
        h('button', { type: 'button', class: 'theme-toggle', [THEME_TOGGLE_ATTR]: '', 'aria-label': 'Toggle day/night mode', title: 'Toggle day/night mode' },
          SunIcon(), MoonIcon()))),
    h('main', { class: 'page-main update-page', id: 'main' },
      h('div', { class: 'update-heading' }, h('h1', null, 'Update your TinyG'), h('p', null, 'No account needed.')),
      h('div', { id: 'firmware-update' }, h('p', null, 'Loading the updater…')),
      h('template', { id: 'update-blog-link' }, h('a', { class: 'update-blog', href: OUTBOUND.synthetosBlog }, 'Read the Synthetos blog')),
    ),
  );
}
