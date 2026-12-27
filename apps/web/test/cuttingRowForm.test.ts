import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { newTool } from '../src/workspace/library.ts';
import { CuttingRowForm } from '../src/workspace/views/tools/CuttingRowForm.ts';
import type { ToolUnit } from '../src/workspace/tools/units.ts';
import { byAttr, one, root, text, type El } from './tree.ts';

it('keeps invalid feed invalid across unit changes and applies corrected RPM entry in metric storage', async () => {
  const host = { childNodes: [] } as unknown as HTMLElement;
  const base = newTool(1);
  const tool = { ...base, geometry: { ...base.geometry, diameter: 6.35, flutes: 2 } };
  const row = { materialRef: { id: 'builtin.mdf', version: 1 }, fz: 0.0635, vc: Math.PI * 6.35 * 12, source: 'user' as const, note: '' };
  const onApply = vi.fn();
  let form: El;
  // Run real Preact hooks while inspecting the form tree without a browser.
  function Probe({ unit }: { unit: ToolUnit }) {
    form = root(h(CuttingRowForm, { tool, row, unit, onApply, onCancel: () => undefined }));
    return null;
  }
  const show = (unit: ToolUnit) => act(() => { render(h(Probe, { unit }), host); });
  const button = (name: string) => one(form, byAttr('data-action', 'cutting-row-' + name)).props;
  const field = (name: string) => one(form, byAttr('data-cutting-field', name)).props;
  const click = (name: string) => act(() => { (button(name)['onClick'] as () => void)(); });
  const input = (name: string, value: string) => act(() => {
    (field(name)['onInput'] as (event: unknown) => void)({ currentTarget: { value } });
  });
  try {
    await show('mm');
    await click('rpm');
    expect(field('rpm')['value']).toBe('12000');
    expect(Number(field('feed')['value'])).toBeCloseTo(1524);
    await input('feed', '1/4');
    await show('in');
    expect(field('feed')['value']).toBe('1/4');
    expect(text(form!)).toContain('Enter a positive, finite feed rate.');
    expect(button('apply')['disabled']).toBe(true);
    await input('feed', '60');
    await input('rpm', '12000.5');
    expect(text(form!)).toContain('Enter a positive whole number for RPM.');
    await input('rpm', '12000');
    await click('direct');
    expect(Number(field('fz')['value'])).toBeCloseTo(0.0025);
    await click('apply');
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ fz: expect.closeTo(0.0635, 10), vc: expect.closeTo(row.vc, 10) }));
  } finally {
    await act(() => { render(null, host); });
  }
});
