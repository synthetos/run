import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUILTIN_MATERIALS } from '@synthetos/library';
import { machineStore, myMaterialStore, ownMaterialStore, toolStore } from '../src/workspace/library.ts';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { EMPTY_SETUP_RECORD } from '@synthetos/library';
import { emptyCache } from '../src/workspace/cloud/cloudCache.ts';
import { connectSetup } from '../src/workspace/cloud/setupSync.ts';
import { PreferencesView, SETUP_AGAIN } from '../src/workspace/views/PreferencesView.tsx';
import { restartSetup } from '../src/wizard/setupActions.ts';
import { stored, storedBinding } from '../src/workspace/storage.ts';
import { record } from './syncFixtures.ts';

const build = { version: '1.2.3', sha: '0123456789abcdef0123456789abcdef01234567' };
let stop: (() => void) | null = null;
afterEach(() => { stop?.(); stop = null; });

const preferences = () => renderToString(h(PreferencesView, { build }));

it('counts the materials that survived a failed save and recovers on the next write', () => {
  const data = new Map<string, string>();
  let full = false;
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem(key: string, value: string) {
      if (full) throw new Error('full');
      data.set(key, value);
    },
  });
  try {
    ownMaterialStore.set(BUILTIN_MATERIALS.slice(0, 1));
    full = true;
    ownMaterialStore.set(BUILTIN_MATERIALS.slice(0, 2));
    expect(ownMaterialStore.value.value).toHaveLength(2);
    expect(preferences()).toContain('My materials</dt><dd>1</dd>');
    expect(preferences()).toContain('Blocked:');
    full = false;
    ownMaterialStore.set(BUILTIN_MATERIALS.slice(0, 2));
    expect(preferences()).toContain('My materials</dt><dd>2</dd>');
    expect(preferences()).toContain('Storage</dt><dd>Available');
  } finally {
    full = false;
    ownMaterialStore.set([]);
    vi.unstubAllGlobals();
  }
});

it.each([myMaterialStore, machineStore, toolStore])('reports a failed library write', store => {
  const previous = store.saved.value;
  try {
    store.saved.value = false;
    expect(preferences()).toContain('Blocked:');
  } finally {
    store.saved.value = previous;
  }
});

it('keeps the accepted account count separate from a refused edit and the local list', () => {
  const store = stored('preference-test', ['local'], Array.isArray);
  const binding = storedBinding('preference-test')!;
  binding.connect(() => false);
  binding.show(['first', 'second']);
  store.set([]);
  expect(store.kept()).toEqual(['first', 'second']);
  binding.disconnect();
  expect(store.kept()).toEqual(['local']);
});

describe('Preferences: Run setup again (spec §6.1)', () => {
  it('is absent without an account', () => {
    expect(renderToString(h(PreferencesView, { build }))).not.toContain('data-action="run-setup-again"');
  });
  it('with an account it offers the button, which brings the wizard back at step 1', () => {
    const cache = emptyCache();
    const content = { ...EMPTY_SETUP_RECORD, dismissed: true, step: 5, done: [1, 2, 3, 4] };
    cache.records = [record('setup', content, 2)];
    stop = connectSetup(cache, { persist: () => true, change: () => undefined }).stop;
    const html = renderToString(h(PreferencesView, { build }));
    expect(html).toContain(`data-action="run-setup-again">${SETUP_AGAIN}<`);
    expect(html).toContain('Walk through machine, firmware, homing, tools and a first project again.');
    expect(html).not.toMatch(/E-stop|never need|Saved in this browser/);
    // The button's handler is the module's restartSetup: assert through the record it writes.
    restartSetup();
    expect(cache.pending[0]).toMatchObject({ content: { dismissed: false, step: 1, done: [] } });
  });
});
