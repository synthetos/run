import { modelFor } from '../src/workspace/views/board/picture/models.ts';
import { ConnectorStrip } from '../src/workspace/views/board/picture/ConnectorStrip.tsx';
import { expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { tinygV8, v8Pins } from '../src/workspace/boardFacts.ts';
import { OverviewTab } from '../src/workspace/views/board/overview.tsx';
import { pictureState } from '../src/workspace/views/board/picture/pictures.ts';
import { v8 } from '../src/workspace/views/board/picture/tinygV8h.ts';
import { boardView } from './boardViews.ts';

it('places every defined terminal once within the image', () => {
  const all = v8.connectors.flatMap(c => c.pins);
  expect(all.map(p => p.ref).sort()).toEqual(v8Pins(tinygV8()).map(p => p.ref).sort());
  for (const p of all) {
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.y).toBeGreaterThanOrEqual(0);
    expect(p.x).toBeLessThan(v8.width);
    expect(p.y).toBeLessThan(v8.height);
  }
});

it('requires a classified exact match, including both hardware fields', () => {
  const id = { hp: 1, hv: 8 };
  expect(pictureState('tinyg-en', id).picture).toBe(v8);
  for (const hv of [6,7,9]) expect(pictureState('tinyg-en', { ...id, hv }).heading).toBe('TinyG v'+hv);
  expect(pictureState('g2core', id).picture).toBeUndefined();
  expect(pictureState(null, id).heading).toBe('Board version not read');
  for (const identity of [{hp: 1}, {hv: 8}, {}])
    expect(pictureState('tinyg-en', identity).heading).toBe('Board version not read');
  expect(pictureState('tinyg-en', {hp:2,hv:8}).picture).toBeUndefined();
});

it('starts disconnected without an illustration and uses live axes on read-only hardware', () => {
  const off = renderToString(h(OverviewTab, {view:null}));
  expect(off).toContain('No board connected');
  expect(off).not.toContain('data-pin=');
  const known = renderToString(h(OverviewTab, {view:boardView({readOnly:true,settings:{'2ma':0}})}));
  expect(known).toContain('Motor 2 · X');
  expect(known).not.toContain('Motor 1 · ');
});

it('groups the two motor coils under their terminals', () => {
  const group = v8.connectors.find(c => c.id === 'M2')!;
  const html = renderToString(h(ConnectorStrip, { group, active: 'M2.3', select: () => undefined }));
  expect(html).toContain('one coil');
  expect(html).toContain('other coil');
});

it('waits for identification before calling the board version unreadable', () => {
  const view = boardView();
  const message = view.message!;
  const pending = { ...view, message: { ...message, snapshot: { ...message.snapshot, base:'IDENTIFYING' as const } } };
  const html = renderToString(h(OverviewTab, {view:pending}));
  expect(html).toContain('Reading the board…');
  expect(html).not.toContain('Board version not read');
  for (const identity of [{hp:1},{hv:8}]) {
    const finished = { ...view, message: { ...message, snapshot: { ...message.snapshot, identity } } };
    const missing = renderToString(h(OverviewTab, { view: finished }));
    expect(missing).toContain('Board version not read');
    expect(missing).not.toContain('Reading the board…');
    expect(missing).not.toContain('data-pin=');
  }
  expect(html).not.toContain('data-pin=');
});

it('loads exactly the approved v8h geometry without a separate binary request', async () => {
  const {geometry} = modelFor(v8.id);
  const bytes = Uint8Array.from(atob(geometry), c=>c.charCodeAt(0));
  expect(bytes.length).toBe(72822);
  const digest = await crypto.subtle.digest('SHA-256',bytes);
  expect(Array.from(new Uint8Array(digest), b=>b.toString(16).padStart(2,'0')).join('')).toBe(
    '0c2be8f845bb4690e09f76f38a4979029ac847da389d19f055c41cd1d46ea997',
  );
});
