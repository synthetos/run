/**
 * The Safe Z field keeps what is typed until it is finished. It used to save on every key: "-" read as empty, was
 * saved as 0 and written back, so "-5" became 5 and Go to zero raised Z to 5.
 */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { describe, expect, it } from 'vitest';
import { createWorkspaceModel, type LiveActions } from '../src/workspace/model.ts';
import { ZeroSection } from '../src/workspace/views/RunView.tsx';
import { one, root, type El } from './tree.ts';
import { snap, view } from './runMotionHarness.ts';

type Handler = (event: unknown) => void;

/** The Offsets panel with a stand-in input that takes each redraw as the browser's own would. */
function panel(stored: number) {
  const model = createWorkspaceModel();
  model.live.value = { ...view(snap(), true, [{ axis: 'z', machine: -20, work: 0 }]), receivedAt: performance.now() };
  model.actions.value = { motion: () => Promise.resolve(null) } as unknown as LiveActions;
  model.zeroMove.value = { epoch: model.live.value.message!.snapshot.epoch, height: stored, accepted: null };
  const input = { value: '' };
  let field: El | undefined;
  const redraw = () => {
    renderToString(h(() => {
      field = one(root(h(ZeroSection, { model })), (el) => el.props['aria-label'] === 'Safe Z height in machine coordinates, mm');
      return null;
    }, null));
    const value = field!.props['value'];
    if (value !== undefined && String(value) !== input.value) input.value = String(value);
  };
  const fire = (name: string, more: object = {}) => { (field!.props[name] as Handler | undefined)?.({ currentTarget: input, preventDefault() {}, ...more }); redraw(); };
  /** A browser's number field reads anything unfinished as empty. */
  const put = (text: string) => { input.value = field!.props['type'] === 'number' && !/^-?\d+(\.\d+)?$/.test(text) ? '' : text; fire('onInput'); };
  redraw();
  input.value = String(field!.props['value'] ?? field!.props['defaultValue']);
  return {
    stored: () => model.zeroMove.value!.height,
    shown: () => input.value,
    type(text: string) { put(''); for (const key of text) put(input.value + key); },
    paste: put,
    key: (key: string) => { fire('onKeyDown', { key }); },
    leave() { fire('onChange'); fire('onBlur'); },
  };
}

describe('Safe Z', () => {
  it.each(['-5', '-2.5', '12', '0', '-0.25'])('typing %s key by key saves it once it is finished', (text) => {
    const field = panel(7);
    field.type(text);
    expect(field.shown()).toBe(text);
    expect(field.stored()).toBe(7);
    field.leave();
    expect(field.stored()).toBe(Number(text));
    expect(field.shown()).toBe(text);
  });

  it.each(['-', '', '-.', 'abc', '7,5', '1e3', '5 mm'])('"%s" is not a height: nothing is saved and the stored one comes back', (text) => {
    const field = panel(7);
    field.paste(text);
    expect(field.stored()).toBe(7);
    field.leave();
    expect(field.stored()).toBe(7);
    expect(field.shown()).toBe('7');
  });

  it.each([['-5', -5], ['−5', -5], [' -2.5 ', -2.5], ['-0', 0]])('pasting "%s" keeps its sign', (text, height) => {
    const field = panel(7);
    field.paste(text);
    field.leave();
    expect(field.stored()).toBe(height);
    expect(field.shown()).toBe(String(height));
  });

  it('the arrow keys still step by 1 mm, through 0', () => {
    const field = panel(0.5);
    field.key('ArrowDown');
    expect(field.stored()).toBe(-0.5);
    field.key('ArrowUp');
    field.key('ArrowUp');
    expect(field.stored()).toBe(1.5);
    expect(field.shown()).toBe('1.5');
    field.paste('-');
    field.key('ArrowUp');
    expect(field.stored()).toBe(1.5);
  });
});
