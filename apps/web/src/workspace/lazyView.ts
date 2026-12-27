import { h, type ComponentChild, type FunctionComponent } from 'preact';
import { useEffect, useState } from 'preact/hooks';

/** Only mount inside OnFirstVisit. A failed download stays local to this pane.
 * Do not reload a running workspace or handle errors from unrelated imports. */
export function lazyView<P extends object>(name: string, load: () => Promise<FunctionComponent<P>>) {
  return function DeferredView(props: P): ComponentChild {
    const [loaded, setLoaded] = useState<{ View: FunctionComponent<P> } | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (failed) return;
      let mounted = true;
      function onPreloadError(): void {
        if (mounted) setFailed(true);
      }
      void load().then(View => {
        if (mounted) setLoaded({ View });
      }, onPreloadError);
      return () => { mounted = false; };
    }, [failed]);
    if (loaded) return h(loaded.View, props);
    function retry(event: MouseEvent & { currentTarget: HTMLButtonElement }): void {
      // The retry button disappears immediately. The rail survives both outcomes.
      event.currentTarget.ownerDocument.querySelector<HTMLButtonElement>('.rail button[aria-current="page"]')?.focus();
      setFailed(false);
    }
    return h('div', { class: 'panel' },
      h('h1', null, name),
      failed
        ? h('p', { role: 'alert' }, 'Could not load ' + name + '. Check your connection and try again.')
        : h('p', { role: 'status' }, 'Loading ' + name + '…'),
      failed ? h('button', { type: 'button', onClick: retry }, 'Try again') : null);
  };
}
