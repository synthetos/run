import { expect, it } from 'vitest';
import { h } from 'preact';
import { Machine } from '../src/wizard/steps/Machine.tsx';
import { draftFromMachine, draftFromTemplate, machineFromDraft, type MachineDraft } from '../src/wizard/machineDraft.ts';
import { CATALOGUE } from '../src/workspace/machineDrawings.ts';
import { one, root } from './tree.ts';

const shapeoko = CATALOGUE.find(t => t.id === 'shapeoko')!;
const lead = CATALOGUE.find(t => t.id === 'lead')!;
const at = '2026-12-28T12:00:00Z';

function pick(draft: MachineDraft, id: string): MachineDraft {
  let result = draft;
  const page = root(h(Machine, { model: null, draft, owner: null, onUseOwner: () => {}, onDraft: d => { result = d; } }));
  const select = one(page, e => e.tag === 'select');
  (select.props.onChange as (e: unknown) => void)({ currentTarget: { value: id } });
  return result;
}

it('updates a suggested name until the person types, even if they type the same name', () => {
  const draft = draftFromTemplate(shapeoko);
  expect(pick(draft, lead.id).name).toBe('My OpenBuilds LEAD');
  expect(pick({ ...draft, name: 'Router' }, lead.id).name).toBe('Router');
  let typed = draft;
  const page = root(h(Machine, { model: null, draft, owner: null, onUseOwner: () => {}, onDraft: d => { typed = d; } }));
  const input = one(page, e => e.tag === 'input' && e.props.value === draft.name);
  (input.props.onInput as (e: unknown) => void)({ currentTarget: { value: draft.name } });
  expect(pick(typed, lead.id).name).toBe(draft.name);
});

it('changes drive, travel and bed together on repeated setup', () => {
  const base = machineFromDraft(draftFromTemplate(shapeoko), null, null, at);
  const updated = machineFromDraft(pick(draftFromMachine(base), lead.id), base, null, at);
  expect(updated).toMatchObject({ id: base.id, drive: lead.drive, travel: lead.travel, bed: { width: 730, depth: 810, toMachine: { z: -90 } } });
});

it('preserves a measured bed even if it matches the original template', () => {
  const initial = machineFromDraft(draftFromTemplate(shapeoko), null, null, at);
  const base = { ...initial, bed: { ...initial.bed!, source: { kind: 'measured' as const, note: 'Measured', at } } };
  const updated = machineFromDraft(pick(draftFromMachine(base), lead.id), base, null, at);
  expect(updated.bed).toMatchObject({ width: 425, depth: 425, toMachine: { z: -75 }, source: { kind: 'measured' } });
});

it('preserves customized bed dimensions, drive and individual travel axes', () => {
  const initial = machineFromDraft({ ...draftFromTemplate(shapeoko), width: 400, thickness: 12 }, null, null, at);
  const base = { ...initial, drive: 'any' as const, travel: { ...initial.travel, y: 460 } };
  const updated = machineFromDraft(pick(draftFromMachine(base), lead.id), base, null, at);
  expect(updated).toMatchObject({ drive: 'any', travel: { x: 730, y: 460, z: 90 }, bed: { width: 400, depth: 810, thickness: 12 } });
});
