import { expect, it } from 'vitest';
import { h } from 'preact';
import { Machine } from '../src/wizard/steps/Machine.tsx';
import { renderToString } from 'preact-render-to-string';
import { draftFromMachine, draftFromTemplate, draftValid, emptyDraft, machineFromDraft, type MachineDraft } from '../src/wizard/machineDraft.ts';
import { CATALOGUE } from '../src/workspace/machineDrawings.ts';
import { one, root, text } from './tree.ts';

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

it('starts with no machine chosen: Next stays off until one is picked, and what the person typed stays', () => {
  const none = emptyDraft();
  expect(draftValid(none)).toBe(false);
  expect(draftValid({ ...none, name: 'Router', width: 500, depth: 500, thickness: 19 })).toBe(false);
  const page = root(h(Machine, { model: null, draft: none, owner: null, onUseOwner: () => {}, onDraft: () => {} }));
  expect(one(page, e => e.tag === 'select').props.value).toBe('');
  const option = one(page, e => e.tag === 'option' && e.props.value === '');
  expect(option.props.disabled).toBe(true);
  expect(text(option)).toBe('Choose a machine');
  expect(renderToString(h(Machine, { model: null, draft: none, owner: null, onUseOwner: () => {}, onDraft: () => {} }))).not.toContain('NaN');
  expect(pick(none, shapeoko.id)).toEqual({ ...draftFromTemplate(shapeoko), edited: {} });
  expect(draftValid(pick(none, shapeoko.id))).toBe(true);
  const typed = pick({ ...none, name: 'Router', edited: { name: true } }, lead.id);
  expect(typed).toMatchObject({ templateId: 'lead', name: 'Router', width: lead.travel.x, depth: lead.travel.y, thickness: 19 });
});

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
