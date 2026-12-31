import { expect, it } from 'vitest';
import { WizardConnect } from '../src/wizard/WizardConnect.tsx';
import { createWorkspaceModel } from '../src/workspace/model.ts';
import { snap, view } from './runMotionHarness.ts';
import { byAttr, one, root, text } from './tree.ts';

it('after a lost connection the wizard names the button below the words', () => {
  const model = createWorkspaceModel();
  model.live.value = view(snap({ overlays: ['LOST'] }));
  const page = root(WizardConnect({ model }));
  expect(text(page)).toContain('Check the cable and the power, then press Reconnect.');
  expect(text(one(page, byAttr('data-action', 'reconnect')))).toBe('Reconnect');
});
