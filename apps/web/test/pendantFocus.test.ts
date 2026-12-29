import { afterEach, expect, it, vi } from 'vitest';
import { containFocus } from '../src/workspace/dialogs/containFocus.ts';

class Target extends EventTarget {
  readonly region: string;
  constructor(region: string) { super(); this.region = region; }
  closest(selector: string) {
    return selector.split(', ').includes(this.region) ? this : null;
  }
}

afterEach(() => vi.unstubAllGlobals());

it.each(['click', 'pointerdown'])('only exempts stop controls and output off from the pendant %s guard', type => {
  vi.stubGlobal('Element', Target);
  vi.stubGlobal('HTMLElement', Target);
  const doc = new EventTarget();
  const root = Object.assign(new Target('dialog'), {
    ownerDocument: doc,
    classList: { contains: (name: string) => name === 'pendant-wrap' },
    contains: (node: Target) => node.region === 'dialog',
  });
  const cleanup = containFocus(root as unknown as HTMLElement, () => true);
  const allowed = (region: string) => {
    const event = new Event(type, { cancelable: true });
    Object.defineProperty(event, 'target', { value: new Target(region) });
    return doc.dispatchEvent(event);
  };
  expect(allowed('dialog')).toBe(true);
  expect(allowed('[data-region="stop-controls"]')).toBe(true);
  expect(allowed('[data-output-off]')).toBe(true);
  expect(allowed('[data-region="machine-strip"]')).toBe(false);
  cleanup();
});
