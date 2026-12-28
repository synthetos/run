/**
 * Paging instead of scrolling (owner walk 2026-11-19: "we dont like scroll bars"): how many fixed-height lines fit
 * a box, one page of a list, and the Back / Next line under it. The box has a height that does not depend on its
 * content (a flex child with min-height 0 that clips), so measuring it is stable; it is measured again whenever it
 * resizes. Before the first measure (and in a render with no layout) everything shows on one page.
 */
import { h, type ComponentChild } from 'preact';
import { useLayoutEffect, useState } from 'preact/hooks';

/** Phone rows wrap to their natural height rather than a fixed pitch. */
export function useStackedRows(): boolean {
  const [stacked, setStacked] = useState(false);
  useLayoutEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const phone = matchMedia('(max-width: 650px)');
    const update = () => setStacked(phone.matches);
    update();
    phone.addEventListener('change', update);
    return () => phone.removeEventListener('change', update);
  }, []);
  return stacked;
}

/** The real distance between two rendered list rows (spacing included); `fallback` with fewer than two rows. */
function rowPitch(el: HTMLElement, fallback: number): number {
  const rows = el.querySelectorAll<HTMLElement>(':scope > ul > li');
  const first = rows[0];
  const second = rows[1];
  if (first === undefined || second === undefined) return fallback;
  const pitch = second.offsetTop - first.offsetTop;
  return pitch > 0 ? pitch : fallback;
}

export function usePageSize(box: { readonly current: HTMLElement | null }, linePx: number): number {
  const [size, setSize] = useState(Number.POSITIVE_INFINITY);
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null || typeof ResizeObserver === 'undefined') return undefined;
    let pitch = linePx;
    const measure = (): void => {
      pitch = rowPitch(el, pitch);
      setSize(Math.max(1, Math.floor(el.clientHeight / pitch)));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [box, linePx]);
  return size;
}

/** Page `page` of `items` at `size` a page, the page kept in range. */
export function pageOf<T>(items: readonly T[], page: number, size: number): { readonly items: readonly T[]; readonly page: number; readonly pages: number } {
  const pages = Number.isFinite(size) && size > 0 ? Math.max(1, Math.ceil(items.length / size)) : 1;
  const at = Math.min(Math.max(0, page), pages - 1);
  return { items: pages === 1 ? items : items.slice(at * size, (at + 1) * size), page: at, pages };
}

/**
 * Back, "Page n of m", Next. Always laid out (hidden by class when there is one page), so showing it never changes
 * the space the list gets. `name` prefixes the actions (`<name>-page-back`, `<name>-page-next`).
 */
export function Pager({ name, page, pages, onPage }: { readonly name: string; readonly page: number; readonly pages: number; readonly onPage: (p: number) => void }): ComponentChild {
  return h(
    'div',
    { class: `pager${pages === 1 ? ' single' : ''}`, 'data-pages': String(pages) },
    h('button', { type: 'button', class: 'small', 'data-action': `${name}-page-back`, disabled: page === 0, onClick: () => onPage(page - 1) }, 'Back'),
    h('span', { class: 'fine' }, `Page ${page + 1} of ${pages}`),
    h('button', { type: 'button', class: 'small', 'data-action': `${name}-page-next`, disabled: page >= pages - 1, onClick: () => onPage(page + 1) }, 'Next'),
  );
}
