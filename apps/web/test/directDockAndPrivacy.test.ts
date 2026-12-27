import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, expectTypeOf, it, vi } from 'vitest';
import { PrivacyPage } from '../src/pages/privacy/PrivacyPage.tsx';
import { PreviewPanel } from '../src/preview/PreviewPanel.tsx';
import { DockResizer } from '../src/workspace/dock/DockResizer.tsx';
import type { DockContext, DockTab } from '../src/workspace/dock/dockTab.ts';
import { notesTab } from '../src/workspace/dock/tabs/notesTab.tsx';
import { root } from './tree.ts';

it('handles arrow steps, Shift and limits without swallowing other keys', () => {
  const onResize = vi.fn();
  const preventDefault = vi.fn();
  function Probe() {
    const { props } = root(DockResizer({ height: 200, max: 450, onResize }));
    expect(props).toMatchObject({ role: 'separator', 'aria-valuenow': 200, 'aria-valuemax': 450 });
    const press = props['onKeyDown'] as (event: unknown) => void;
    for (const key of ['ArrowUp', 'ArrowDown', 'Home', 'End', 'Tab']) {
      press({ key, shiftKey: key === 'ArrowDown', preventDefault });
    }
    return null;
  }
  renderToString(h(Probe, {}));
  expect(onResize.mock.calls).toEqual([[224], [128], [96], [450]]);
  expect(preventDefault).toHaveBeenCalledTimes(4);
});

it('offers an empty Notes pane without a badge in the disconnected dock', () => {
  expectTypeOf<Parameters<DockTab['Pane']>[0]>().toEqualTypeOf<{ readonly ctx: DockContext; readonly active: boolean }>();
  const html = renderToString(h(PreviewPanel, { spawn: null, layout: parts => {
    const ctx: DockContext = { parts, model: null, advanced: false, stops: {} };
    expect(notesTab.available(ctx)).toBe(true);
    expect(notesTab.badge?.(ctx)).toBeNull();
    return h(notesTab.Pane, { ctx, active: true });
  } }));
  expect(html).toContain('data-notes="empty"');
});

it('marks Privacy as the current page and links its section to a visible heading', () => {
  const html = renderToString(h(PrivacyPage, { build: { version: '1.0.0', sha: 'a'.repeat(40) } }));
  expect(html).toContain('href="/privacy/" aria-current="page"');
  expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  expect(html).toContain('<h1>Privacy</h1>');
  const heading = html.match(/<section[^>]*aria-labelledby="([^"]+)"/)?.[1];
  expect(heading).toBeTruthy();
  expect(html).toContain(`<h2 id="${heading}">`);
});
