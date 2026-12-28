import { h, type ComponentChildren, type ComponentChild } from 'preact';
import type { BuildInfo } from '../build-info/buildInfo.ts';
import { SiteFooter } from '../shell/SiteFooter.tsx';
import { type Route, SiteHeader } from '../shell/SiteHeader.tsx';

/**
 * The frame of every static page (/safety/, /privacy/, the 404 page): the
 * header, the page and the footer. Prerendered at
 * build time; these pages need no JavaScript except the theme toggle.
 */
export function StaticPage(props: { readonly build: BuildInfo; readonly current: Route; readonly children?: ComponentChildren }): ComponentChild {
  return h(
    'div',
    { class: 'page' },
    h(SiteHeader, { current: props.current }),
    h('main', { class: 'page-main', id: 'main' }, props.children),
    h(SiteFooter, { build: props.build }),
  );
}
