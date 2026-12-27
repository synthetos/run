import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, expect, it, vi } from 'vitest';
import { StaticPage } from '../src/pages/StaticPage.tsx';
import { copyText } from '../src/report/clipboard.ts';
import { dockTabs, registerDockTab } from '../src/workspace/dock/registry.ts';
import { librarySection } from '../src/workspace/jobWorkflow.ts';
import { LibraryView } from '../src/workspace/views/LibraryView.tsx';

afterEach(() => vi.unstubAllGlobals());

it('moves a registered dock tab without duplicating it or disturbing its siblings', () => {
  const before = dockTabs();
  const last = before.at(-1)!;
  try {
    registerDockTab({ ...last, label: 'Updated' }, { after: before[0]!.id });
    expect(dockTabs()).toEqual([before[0], { ...last, label: 'Updated' }, ...before.slice(1, -1)]);
  } finally {
    registerDockTab(last);
  }
  expect(dockTabs()).toEqual(before);
});

it.each(['success', 'refusal', 'exception'])('removes the copy buffer and restores focus on clipboard %s', outcome => {
  class Element { focus = vi.fn(); }
  vi.stubGlobal('HTMLElement', Element);
  const activeElement = new Element();
  const area = { value: '', setAttribute: vi.fn(), select: vi.fn(), remove: vi.fn() };
  const doc = {
    activeElement, createElement: vi.fn(() => area), body: { appendChild: vi.fn() },
    execCommand: vi.fn(() => {
      if (outcome === 'exception') throw new Error('Clipboard unavailable');
      return outcome === 'success';
    }),
  };
  const report = '<part>\nG0 X1';
  expect(copyText(doc as unknown as Document, report)).toBe(outcome === 'success');
  expect(doc.createElement).toHaveBeenCalledWith('textarea');
  expect(area.value).toBe(report);
  expect(area.select).toHaveBeenCalledOnce();
  expect(doc.execCommand).toHaveBeenCalledWith('copy');
  expect(area.remove).toHaveBeenCalledOnce();
  expect(activeElement.focus).toHaveBeenCalledOnce();
});

it('keeps static content inside the main landmark and marks the current route', () => {
  const build = { version: '1.0.0', sha: 'a'.repeat(40) };
  const html = renderToString(h(StaticPage, { build, current: '/wiring/' }, h('p', null, 'Page content')));
  expect(html).toContain('href="/wiring/" aria-current="page"');
  expect(html).toMatch(/<main[^>]*id="main"[^>]*><p>Page content<\/p><\/main>/);
});

it('exposes only the selected Library pane while preserving the other tabs', () => {
  const original = librarySection.value;
  try {
    for (const current of ['tools', 'materials', 'catalog', 'machines'] as const) {
      librarySection.value = current;
      const html = renderToString(h(LibraryView, { model: null, onView: vi.fn() }));
      const panes = html.match(/<div[^>]*id="library-pane-[^"]+"[^>]*>/g) ?? [];
      expect(panes).toHaveLength(4);
      const visible = panes.filter(tag => !tag.includes(' hidden'));
      expect(visible).toHaveLength(1);
      expect(visible[0]).toContain(`aria-labelledby="library-tab-${current}"`);
    }
  } finally {
    librarySection.value = original;
  }
});
