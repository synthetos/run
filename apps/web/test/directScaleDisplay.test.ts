import { afterEach, expect, it } from 'vitest';
import { clearDraft, setDraft } from '../src/workspace/boardFacts.ts';
import { stepsChange } from '../src/workspace/settings/stepsChange.ts';
import { withUnit } from '../src/workspace/settings/units.ts';
import { boardView } from './boardViews.ts';

afterEach(() => { clearDraft(); });

it('keeps negative fractions and spaces degree rates differently from angles', () => {
  expect(withUnit(-0.125, 'deg', 4)).toBe('-0.1250°');
  expect(withUnit(1.8, 'deg/step')).toBe('1.8° per step');
  expect(withUnit(230400, 'deg/min')).toBe('230 400 °/min');
  expect(withUnit(0.04923, 'mm', 3, true)).toBe('0.049 in');
  expect(withUnit(20, 'Mmm/min3', undefined, true)).toBe('20 million in/min³');
  expect(withUnit(16, 'microsteps')).toBe('16');
});

const settings = { '1mi': 8, '1sa': 1.8, '1tr': 2, '1ma': 0 };

it('combines pending changes for one motor and uses its axis to choose the unit', () => {
  setDraft('1mi', 16);
  setDraft('1tr', 1);
  expect(stepsChange('1mi', boardView({ settings, unit: 1 }))).toBe('Steps per mm: 800 → 3 200');
  expect(stepsChange('1tr', boardView({ settings, unit: 0 }))).toBe('Steps per inch: 800 → 3 200');
  setDraft('1ma', 3);
  expect(stepsChange('1sa', boardView({ settings, unit: 0 }))).toBe('Steps per degree: 800 → 3 200');
});

it('omits unchanged, unrelated and unavailable changes and distinguishes an unread value from zero', () => {
  setDraft('1mi', 8);
  expect(stepsChange('1mi', boardView({ settings }))).toBeNull();
  setDraft('1mi', 16);
  expect(stepsChange('1mi', null)).toBeNull();
  expect(stepsChange('1mi', boardView({ settings, settingsWrites: false }))).toBeNull();
  expect(stepsChange('1ma', boardView({ settings }))).toBeNull();
  const partial = boardView({ settings: { '1sa': 1.8, '1tr': 2 } });
  expect(stepsChange('1mi', partial)).toBe('Steps per mm: Not read → 1 600');
});

it('uses all reversed scale values instead of unrelated drafts', () => {
  setDraft('1ma', 3);
  expect(stepsChange('1mi', boardView({ settings }), { '1mi': 16, '1tr': 1 })).toBe('Steps per mm: 800 → 3 200');
});

it('marks both rates estimated when travel changes under a rounded step angle', () => {
  const view = boardView({settings:{...settings,'1sa':0.056,'1tr':1.25}});
  setDraft('1tr',2);
  expect(stepsChange('1tr',view)).toBe('Steps per mm: about 41 140 → about 25 710');
});
