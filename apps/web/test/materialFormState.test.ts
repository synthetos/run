import { describe, expect, it } from 'vitest';
import { BUILTIN_MATERIALS, TOOL_MATERIALS } from '@synthetos/library';
import { fieldsFromForm, materialFormOf } from '../src/workspace/views/materialFormState.ts';

const blank = materialFormOf(null);
const tool = TOOL_MATERIALS[0]!;
const cut = { ...blank.cutting[tool]!, on: true };
const mdf = BUILTIN_MATERIALS.find(m => m.id === 'builtin.mdf')!;

it.each(['do-not-machine', 'caution'] as const)('refuses blank %s notes without losing existing material data', severity => {
  const form = materialFormOf(mdf);
  const original = structuredClone(form);
  const safety = [...form.safety, { severity, text: '   ' }];
  expect(fieldsFromForm({ ...form, safety }, mdf)).toMatch(/Safety note 2/);
  expect(form).toEqual(original);
  const completed = [...form.safety, { severity, text: 'Check the sample.' }];
  expect(fieldsFromForm({ ...form, safety: completed }, mdf)).toMatchObject({
    safety: completed, cutting: severity === 'do-not-machine' ? [] : mdf.cutting,
  });
});

it.each(['fzMin', 'fzMax'])('refuses a missing %s even when the material has saved chip loads', field => {
  const form = materialFormOf(mdf);
  const key = mdf.cutting[0]!.toolMaterial;
  const row = { ...form.cutting[key]!, fzMin: '0.001', fzMax: '0.02', [field]: '' };
  expect(fieldsFromForm({ ...form, cutting: { ...form.cutting, [key]: row } }, mdf)).toMatch(/^Enter the chip load range/);
});

it('validates speed, chip load and frame engagement in order', () => {
  const fields = (patch: Partial<typeof cut>) => fieldsFromForm({ ...blank, name: 'Test', cutting: { [tool]: { ...cut, ...patch } } }, null);
  expect(fields({})).toMatch(/^Enter the surface speed range/);
  const speed = { vcMin: '10', vcMax: '20' };
  expect(fields(speed)).toMatch(/^Enter the chip load range/);
  const ranges = { ...speed, fzMin: '0.01', fzMax: '0.02' };
  expect(fields(ranges)).toMatch(/^Enter the depth and width/);
  expect(fields({ ...ranges, ap: ['1', '2', '3'], ae: ['4', '5', '6'] })).toMatchObject({
    cutting: [{ toolMaterial: tool, vc: { value: { min: 10, max: 20 } },
      engagement: { value: { hobby: { ap: 1, ae: 4 }, medium: { ap: 2, ae: 5 }, rigid: { ap: 3, ae: 6 } } } }],
  });
});

it.each(['1/2', '6oops', '3e', '2.5.1', '0x10', '0', '-1', 'Infinity'])('names invalid sheet entry %s instead of saving a prefix', entry => {
  const result = fieldsFromForm({ ...blank, name: 'Test', sheets: `3, ${entry}, 6` }, null);
  expect(typeof result).toBe('string');
  expect(result).toContain(entry);
});

it('accepts complete decimal thicknesses in millimetres', () => {
  expect(fieldsFromForm({ ...blank, name: 'Test', sheets: '.5, 6.35' }, null)).toMatchObject({
    stockForms: [{ thickness: 0.5 }, { thickness: 6.35 }],
  });
});

it('omits cutting data for prohibited materials and preserves stock and safety wording', () => {
  const form = { ...blank, name: ' Sample ', cutting: { [tool]: cut }, sheets: '3, 6', bars: '10 12',
    safety: [{ severity: 'do-not-machine' as const, text: ' Avoid ' }] };
  expect(fieldsFromForm(form, null)).toMatchObject({ name: 'Sample', cutting: [], safety: [{ severity: 'do-not-machine', text: 'Avoid' }],
    stockForms: [{ kind: 'sheet', thickness: 3 }, { kind: 'sheet', thickness: 6 }, { kind: 'bar', diameter: 10 }, { kind: 'bar', diameter: 12 }] });
});

describe.each([['sheets', 'thickness'], ['bars', 'diameter']] as const)('the list of %s', (list, size) => {
  const read = (typed: string) => {
    const fields = fieldsFromForm({ ...blank, name: 'Test', [list]: typed }, null);
    return typeof fields === 'string' ? fields : fields.stockForms.map(s => (s as unknown as Record<string, number>)[size]);
  };

  it.each([['19,5', '19,5'], ['3, 19,5, 6', '19,5'], ['12,19,5', '12,19,5'], ['3,6,12', '3,6,12'], ['3 ,5', ',5'], ['0', '0'], ['3, 5mm,', '5mm']])('"%s" is refused, and the message quotes "%s" whole', (typed, quoted) => {
    expect(read(typed)).toBe(`“${quoted}” — Stock sizes are positive numbers in millimetres, separated by a comma and a space.`);
  });

  it.each(['3, 6.35, 12', '3 6.35 12', '3\n6.35\r\n12\n', '3\t6.35\t12', '3,\n6.35,\t12,', '3,, 6.35 12', '  3 , 6.35,  12  '])('%j gives three sizes', (typed) => {
    expect(read(typed)).toEqual([3, 6.35, 12]);
  });

  it('an empty list has no sizes', () => {
    expect([read(''), read(' '), read(',')]).toEqual([[], [], []]);
  });
});

it('a saved material opens and saves again with the same sizes in both lists', () => {
  const stockForms = [{ kind: 'sheet', thickness: 3 }, { kind: 'sheet', thickness: 19.5 }, { kind: 'sheet', thickness: 0.8 }, { kind: 'bar', diameter: 10 }, { kind: 'bar', diameter: 12.7 }] as const;
  const saved = { ...mdf, stockForms };
  const form = materialFormOf(saved);
  expect([form.sheets, form.bars]).toEqual(['3, 19.5, 0.8', '10, 12.7']);
  expect(fieldsFromForm(form, saved)).toMatchObject({ stockForms });
});
