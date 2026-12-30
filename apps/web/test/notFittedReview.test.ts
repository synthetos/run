import { expect, it } from 'vitest';
import { planSettingsWrite } from '@synthetos/schema';
import { forwardGuard } from '../src/live/settingsRevert.ts';
import { stageMissingSwitch, confirmMissingSwitch } from '../src/workspace/settings/missingSwitch.ts';
import { clearDraft, draftStore } from '../src/workspace/boardFacts.ts';
import { snap } from './runMotionHarness.ts';

it('ties Not fitted to this single C5 high-risk change and this board', () => {
  const s = snap();
  const plan = planSettingsWrite('tinyg-en', [{ key: 'zsx', value: 0 }], { xsn: 0, xsx: 0, ysn: 0, ysx: 2, zsn: 0, zsx: 1, asn: 0, asx: 0 });
  if (!plan.ok) throw Error('missing plan');
  clearDraft();
  stageMissingSwitch('zsx', s);
  expect(draftStore.value.peek()).toEqual({ zsx: 0 });
  expect(plan.changes[0]?.risk.highRisk).toBe(true);
  expect(forwardGuard(s, plan.changes).notFitted).toBeUndefined();
  confirmMissingSwitch(plan.changes, s);
  expect(forwardGuard(s, plan.changes).notFitted).toBe(true);
  expect(forwardGuard(s, plan.changes).notFitted).toBeUndefined();
  clearDraft();
  stageMissingSwitch('zsx', s);
  confirmMissingSwitch(plan.changes, { ...s, epoch: s.epoch + 1 });
  expect(forwardGuard(s, plan.changes).notFitted).toBeUndefined();
  clearDraft();
});
