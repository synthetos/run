import { memoryDeviceSafety } from '../src/live/deviceSafety.ts';
import { restoreMotionAnswers, answered, remember } from '../src/live/motionAnswers.ts';
import { c4, c23, c26 } from '@synthetos/safety';
import { h, render, type ComponentChild } from 'preact';
import { act } from 'preact/test-utils';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { HomeQuick, HomeSection } from '../src/workspace/homing.ts';
import { createWorkspaceModel, type LiveActions, type LiveView } from '../src/workspace/model.ts';
import { ReviewExits } from '../src/workspace/reviewExits.ts';
import { snap, view } from './runMotionHarness.ts';
import { all, byAttr, one, root, text, type El } from './tree.ts';

beforeEach(() => restoreMotionAnswers(memoryDeviceSafety()));

it('remembers only accepted actions in the same device store and asks again for unreadable answers', async () => {
  const store = memoryDeviceSafety();
  await restoreMotionAnswers(store);
  remember('C4');
  remember('C24');
  await restoreMotionAnswers(memoryDeviceSafety());
  expect(answered('C4')).toBe(false);
  await restoreMotionAnswers(store);
  expect(answered('C4')).toBe(true);
  expect(answered('C24')).toBe(true);
  expect(answered('C25')).toBe(false);
  expect(answered('C26')).toBe(false);
  await restoreMotionAnswers({ ...store, get: async () => 'true' });
  expect(answered('C4')).toBe(false);
  await restoreMotionAnswers({ ...store, get: async () => { throw new Error('offline'); } });
  expect(answered('C24')).toBe(false);
});

// Preact owns the hook state. Capture the inspector tree without mounting DOM nodes.
async function mount(panel: () => ComponentChild) {
  const host = { childNodes: [] } as unknown as HTMLElement;
  let tree: El;
  function Probe() {
    tree = root(panel());
    return null;
  }
  onTestFinished(() => act(() => { render(null, host); }));
  const show = () => act(() => { render(h(Probe, {}), host); });
  await show();
  return { tree: () => tree, show };
}

function click(button: El) {
  expect(button.props['disabled']).not.toBe(true);
  return act(() => { (button.props['onClick'] as () => void)(); });
}

function confirm(tree: El, safety: string, message: string) {
  const card = one(tree, byAttr('data-safety', safety));
  expect(text(one(card, el => el.tag === 'p'))).toBe(message);
  return click(one(card, byAttr('data-action', 'motion-confirm')));
}

it.each([
  { id: 'SIM-EN-0001', reference: { revision: 7 }, boardId: 'SIM-EN-0001', revision: 8 },
  { id: '', reference: {}, boardId: 'unknown board', revision: 2 },
])('Keep confirms C23 for $boardId revision $revision before accepting drift', async ({ id, reference, boardId, revision }) => {
  const model = createWorkspaceModel();
  const live = view(snap({ overlays: ['NEEDS_REVIEW'], identity: { id } }));
  model.live.value = {
    ...live,
    readout: { ...live.readout, phase: {
      kind: 'drift', accepted: false, hash: 'a'.repeat(64),
      reference: { deviceHash: 'b'.repeat(64), settings: {}, at: '2026-10-01', ...reference },
      result: { drift: true, reasons: ['hash'], diffs: [] },
    } },
  };
  const keepBoardSettings = vi.fn();
  model.actions.value = { ...({} as LiveActions), keepBoardSettings };
  const { tree } = await mount(() => ReviewExits({ model, onReview: vi.fn() }));
  await click(one(tree(), byAttr('data-action', 'review-keep')));
  expect(keepBoardSettings).not.toHaveBeenCalled();
  await confirm(tree(), 'C23', c23({ boardId, revision, machineName: 'this machine' }));
  expect(keepBoardSettings).toHaveBeenCalledOnce();
});

async function homePanel(panel: typeof HomeSection) {
  const model = createWorkspaceModel();
  const motion = vi.fn(async () => null);
  model.actions.value = { ...({} as LiveActions), motion };
  const settings = { xam: 1, xsn: 0, xsx: 1, xsv: 500, xtn: 0, xtm: 100, xlb: 2, yam: 1, ysn: 1, ysx: 0, ysv: 500 };
  const setMotion = (enabled: boolean) => {
    model.live.value = { ...view(snap(), enabled), readout: { dialectId: 'tinyg-en', phase: { kind: 'recorded', hash: 'x' }, settings } } as LiveView;
  };
  setMotion(true);
  const { tree, show } = await mount(() => panel({ model }));
  const enable = async (on: boolean) => { setMotion(on); await show(); };
  return { tree, enable, motion };
}

it('Home X confirms only X even with Y configured, and hides C4 if motion becomes unavailable', async () => {
  const { tree, enable, motion } = await homePanel(HomeSection);
  await click(one(tree(), byAttr('aria-label', 'Home X')));
  await enable(false);
  expect(all(tree(), byAttr('data-safety', 'C4'))).toHaveLength(0);
  await enable(true);
  expect(motion).not.toHaveBeenCalled();
  await click(one(tree(), byAttr('data-action', 'motion-cancel')));
  expect(answered('C4')).toBe(false);
  await click(one(tree(), byAttr('aria-label', 'Home X')));
  await confirm(tree(), 'C4', c4({ axes: 'X', searchMm: 102 }));
  expect(motion).toHaveBeenCalledExactlyOnceWith({ op: 'home', axes: ['x'] });
  await click(one(tree(), byAttr('aria-label', 'Home Y')));
  expect(motion).toHaveBeenCalledTimes(2);
  expect(motion).toHaveBeenLastCalledWith({ op: 'home', axes: ['y'] });
});

it.each([['HomeSection', HomeSection], ['HomeQuick', HomeQuick]] as const)('%s confirms setting XYZ zero with C26', async (_, panel) => {
  const { tree, enable, motion } = await homePanel(panel);
  await click(one(tree(), byAttr('aria-label', 'Set machine zero here, without homing')));
  await enable(false);
  expect(all(tree(), byAttr('data-safety', 'C26'))).toHaveLength(0);
  await enable(true);
  expect(motion).not.toHaveBeenCalled();
  await confirm(tree(), 'C26', c26());
  expect(motion).toHaveBeenCalledExactlyOnceWith({ op: 'setPosition', axes: ['x', 'y', 'z'] });
  // Once accepted, the button itself names the axes it sets.
  await click(one(tree(), byAttr('aria-label', 'Set X, Y and Z to zero here')));
  expect(motion).toHaveBeenCalledTimes(2);
});
