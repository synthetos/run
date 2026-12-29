import { h, type ComponentChild } from 'preact';
import { useEffect } from 'preact/hooks';
import { type PreviewParts } from '../../../preview/PreviewPanel.tsx';
import { on } from '../../../preview/PreviewView.tsx';
import { readStored, writeStored } from '../../storage.ts';
import { storageReady } from '../../../memberScope.ts';


/** Traverses (G0) on or off: a toolbar toggle, remembered in this browser. */
export function TraverseToggle({ parts }: { readonly parts: PreviewParts }): ComponentChild {
  const { state, actions } = parts;
  const onRapids = actions.onRapids;
  const loaded = storageReady.value;
  useEffect(() => {
    if (!loaded) return;
    const stored = readStored('preview-traverses', (v: unknown): v is boolean => typeof v === 'boolean');
    if (stored !== null && stored !== state.showRapids) onRapids?.(stored);
    // Once, when the actions arrive.
  }, [loaded, onRapids === undefined]);
  return h(
    'button',
    {
      type: 'button',
      class: 'tool-toggle',
      'aria-pressed': state.showRapids ? 'true' : 'false',
      disabled: !state.ready,
      'data-preview': 'rapids',
      title: state.showRapids ? 'Hide traverses (G0 moves)' : 'Show traverses (G0 moves)',
      ...on('onClick', onRapids, (f) => () => {
        const next = !state.showRapids;
        writeStored('preview-traverses', next);
        f(next);
      }),
    },
    h('span', { class: 'toggle-dash', 'aria-hidden': 'true' }),
    'Traverses',
  );
}
