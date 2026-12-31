/** A jog press refused while its travel is read says so until the next press, and never moves by itself (bench 201, P1-2). */
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { MotionCommand } from '../src/machine-worker/rpc.ts';
import { createWorkspaceModel, type LiveActions } from '../src/workspace/model.ts';
import { JogSection } from '../src/workspace/views/run/jog.tsx';
import { snap, view } from './runMotionHarness.ts';
import { all, byAttr, one, root, text, type El } from './tree.ts';

const CHECKED = 'X travel checked. Jog again.';
const FAILED = 'Run could not check X travel. Try the jog again.';
const reading = (pending: boolean) => ({ live: { ...snap().live, jogRead: { axes: ['x'], pending } } });

beforeEach(() => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', new EventTarget());
});
afterEach(() => { vi.unstubAllGlobals(); });

async function jogPanel(answers: (string | null | Promise<string | null>)[]) {
  const model = createWorkspaceModel();
  model.live.value = view(snap());
  const sent: MotionCommand[] = [];
  model.actions.value = { motion: async (c: MotionCommand) => { sent.push(c); return answers.shift() ?? null; } } as unknown as LiveActions;
  const host = { childNodes: [] } as unknown as HTMLElement;
  let tree: El;
  function Probe() { tree = root(h(JogSection, { model })); return null; }
  const draw = () => act(() => { render(h(Probe, {}), host); });
  onTestFinished(() => act(() => { render(null, host); }));
  await draw();
  return {
    sent,
    note: () => all(tree, byAttr('data-jog', 'note')).map(text),
    report: async (extra: Record<string, unknown> = {}) => { model.live.value = view(snap(extra)); await draw(); },
    press: async () => {
      const contact = { pointerId: 1, isPrimary: true, button: 0, buttons: 1, ctrlKey: false };
      await act(async () => {
        window.dispatchEvent(Object.assign(new Event('pointerdown'), contact));
        (one(tree, byAttr('aria-label', 'X+')).props['onPointerDown'] as (e: unknown) => void)({ ...contact, currentTarget: {} });
        window.dispatchEvent(Object.assign(new Event('pointerup'), contact));
        await Promise.resolve();
      });
      await draw();
    },
    key: async () => {
      const key = { key: 'ArrowRight', repeat: false };
      await act(async () => {
        window.dispatchEvent(Object.assign(new Event('keydown'), key));
        (one(tree, byAttr('data-jog', 'panel')).props['onKeyDown'] as (e: unknown) => void)({ ...key, target: null, preventDefault: () => {}, currentTarget: { focus: () => {} } });
        await Promise.resolve();
      });
      await draw();
    },
  };
}

it('says that the travel is checked until the next press, and sends nothing by itself', async () => {
  const jog = await jogPanel(['Checking X travel…', null]);
  await jog.press();
  // The answer came before the first report of the read: nothing is known yet.
  expect(jog.note()).toEqual([]);
  await jog.report(reading(true));
  expect(jog.note()).toEqual([]);
  await jog.report(reading(false));
  expect(jog.note()).toEqual(['Checking X travel…']);
  await jog.report();
  expect(jog.note()).toEqual([CHECKED]);
  await jog.report();
  expect(jog.note()).toEqual([CHECKED]);
  expect(jog.sent).toHaveLength(1);
  await jog.press();
  expect(jog.note()).toEqual([]);
  expect(jog.sent).toHaveLength(2);
});

it.each(['press', 'key'] as const)('the next %s takes the words away before its answer comes', async how => {
  vi.stubGlobal('Element', class {});
  Object.assign(document, { hasFocus: () => true });
  const jog = await jogPanel(['Checking X travel…', new Promise<string | null>(() => {})]);
  await jog.press();
  await jog.report();
  expect(jog.note()).toEqual([CHECKED]);
  await jog[how]();
  expect(jog.sent).toHaveLength(2);
  expect(jog.note()).toEqual([]);
});

it('says only that it failed when the read did',async () => {
  const jog = await jogPanel(['Checking X travel…']);
  await jog.press();
  await jog.report({ notices: { motion: { kind: 'refused', text: FAILED, at: 1 } } });
  expect(jog.note()).toEqual([FAILED]);
  // Another action retires that message. The travel is still not checked.
  await jog.report();
  expect(jog.note()).toEqual([]);
});

it('says it too when the read was over before any report showed it', async () => {
  const jog = await jogPanel(['Checking X travel…']);
  await jog.press();
  await jog.report();
  expect(jog.note()).toEqual([CHECKED]);
});

it.each([
  ['the connection is another one', { epoch: 2 }],
  ['jogging is not possible now', { overlays: ['STALE'] }],
])('is silent when %s', async (_name, extra) => {
  const jog = await jogPanel(['Checking X travel…']);
  await jog.press();
  await jog.report(extra);
  expect(jog.note()).not.toContain(CHECKED);
});

it('a read nobody pressed for says nothing', async () => {
  const jog = await jogPanel([]);
  await jog.report(reading(true));
  await jog.report();
  expect(jog.note()).toEqual([]);
});
