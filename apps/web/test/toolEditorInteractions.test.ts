import { h, type ComponentChild } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it, vi } from 'vitest';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { ToolDrawing } from '../src/workspace/toolDrawing/ToolDrawing.ts';
import { ToolShapeFields } from '../src/workspace/views/ToolShapeFields.ts';
import { all, byAttr, one, root, text, type El } from './tree.ts';

// Expand inside a Preact render so useMemo and the length editor's hooks have a component.
function rendered(node: ComponentChild): El {
  const trees: El[] = [];
  renderToString(h(() => { trees.push(root(node)); return null; }, null));
  return trees[0]!;
}

it('draws each measured dimension with two extensions, one arrow line and a centred editable label', () => {
  const onPick = vi.fn();
  const tool = { type: 'flat' as const, geometry: { diameter: 6, shank: 8, flutes: 2, fluteLength: 22, overallLength: 50, stickout: 30 } };
  const svg = rendered(h(ToolDrawing, { tool, onPick }));
  const dimensions = { diameter: 'Ø6', shank: 'Ø8', fluteLength: 'Flutes 22', overallLength: 'Overall 50', stickout: 'Stickout: out of the holder 30' };
  for (const [key, label] of Object.entries(dimensions)) {
    const group = one(svg, byAttr('data-dim', key));
    expect(all(group, byAttr('class', 'tf-ext'))).toHaveLength(2);
    const line = one(group, byAttr('class', 'tf-dimline'));
    expect(line.tag).toBe('line');
    const caption = one(group, el => el.tag === 'text');
    expect(text(caption)).toBe(label);
    const { x, y, transform } = caption.props;
    const { x1, x2, y1, y2 } = line.props;
    if (key === 'diameter' || key === 'shank') {
      expect(y1).toBe(y2);
      expect(x).toBe((Number(x1) + Number(x2)) / 2);
      expect(y).toBe(Number(y1) + (key === 'diameter' ? 12 : -4));
    } else {
      expect(x1).toBe(x2);
      expect(y).toBe((Number(y1) + Number(y2)) / 2);
      expect(transform).toBe(`rotate(-90 ${x} ${y})`);
    }
    (group.props.onClick as () => void)();
    expect(onPick).toHaveBeenLastCalledWith(key);
  }
});

const base = SEED_TOOLS[0]!.tool;
const geometry = { ...base.geometry, vAngle: 60, tipWidth: 1, stickout: 30 };
const tool = { ...base, type: 'v-bit' as const, geometry };

it.each(['plain', 'mm', 'inches'])('edits zero tip width and clears only optional lengths in the %s editor', editor => {
  const set = vi.fn();
  const onValidity = vi.fn();
  const plain = editor === 'plain';
  const unit = editor === 'inches' ? 'in' as const : 'mm' as const;
  const props = plain ? { tool, set } : { tool, set, unit, onValidity };
  const fields = rendered(h('div', null, h(ToolShapeFields, props)));
  const labels = all(fields, el => el.tag === 'label').slice(1);
  const stickout = `Stickout (optional)${unit}How far the bit sticks out of the collet.`;
  expect(labels.map(text)).toEqual(['V angle (included)°', 'Tip width' + unit, 'Shank diameter' + unit, stickout]);
  const enter = (name: string, value: string) => {
    const input = one(fields, byAttr('data-tool-field', name));
    if (name === 'stickout') expect(input.props.placeholder).toBe('Optional');
    else if (plain) expect(input.props.placeholder).toBe(name === 'shank' ? undefined : 'Not set');
    const handler = plain ? input.props.onChange : input.props.onInput;
    (handler as (event: unknown) => void)({ currentTarget: { value } });
  };
  enter('tipWidth', '0');
  enter('shank', '');
  enter('shank', '0');
  enter('stickout', '');
  const { stickout: _stickout, ...cleared } = geometry;
  expect(set.mock.calls).toEqual([[{ geometry: { ...geometry, tipWidth: 0 } }], [{ geometry: cleared }]]);
  if (!plain) expect(onValidity.mock.calls).toEqual([['tipWidth', true], ['shank', false], ['shank', false], ['stickout', true]]);
});
