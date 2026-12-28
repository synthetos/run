/**
 * The tool inspector's type and shape fields: the tool's type, then only the shape numbers that type takes
 * (V angle and tip for a V-bit, corner radius for a bull nose, point angle for a drill), shank and stickout.
 * The 3D view and the carving draw the tool from these (docs/design/tool-sim.md). Saving goes through the
 * library's validator; a refusal is shown by the inspector.
 */
import { LengthField } from './tools/LengthField.tsx';
import type { ToolUnit } from '../tools/units.ts';
import { h, type ComponentChild } from 'preact';
import { TOOL_TYPES, type Tool, type ToolType } from '@synthetos/library';
import { TOOL_KINDS } from '../library.ts';
import { geometryForType, SHAPE_FIELD_LABELS, shapeFields, type ShapeField } from '../toolShape.ts';

type Patch = (patch: Readonly<Record<string, unknown>>) => void;

interface ShapeInput {
  readonly key: string;
  readonly label: string;
  readonly unit: string;
  readonly value: number | undefined;
  readonly allowZero: boolean;
  readonly onChange: (n: number | undefined) => void;
  readonly optional?: boolean;
}

function shapeInput({ key, label, unit, value, allowZero, onChange, optional = false }: ShapeInput): ComponentChild {
  return h(
    'label',
    { class: 'field', key },
    h('span', null, label),
    h(
      'span',
      { class: 'unit-input' },
      h('input', {
        type: 'number',
        step: 'any',
        min: 0,
        value: value ?? '',
        placeholder: optional ? 'Not set' : undefined,
        'data-tool-field': key,
        onChange: (e: Event) => {
          const raw = (e.currentTarget as HTMLInputElement).value.trim();
          if (raw === '' && optional) return onChange(undefined);
          const n = Number.parseFloat(raw);
          if (Number.isFinite(n) && (n > 0 || (allowZero && n === 0))) onChange(n);
        },
      }),
      h('i', null, unit),
    ),
  );
}

/** The type picker and the shape numbers for `tool`. */
export function ToolShapeFields({ tool, set, unit, onValidity }: { readonly tool: Tool; readonly set: Patch; readonly unit?: ToolUnit; readonly onValidity?: (field: string, valid: boolean) => void }): ComponentChild {
  const g = tool.geometry;
  const geo = (field: string, n: number | undefined): void => {
    const next: Record<string, unknown> = { ...g };
    if (n === undefined) delete next[field];
    else next[field] = n;
    set({ geometry: next });
  };
  const input = (options: ShapeInput): ComponentChild => {
    if (unit === undefined || onValidity === undefined) return shapeInput(options);
    const { key, label, unit: suffix, value, allowZero, optional = false, onChange } = options;
    const hint = key === 'stickout' ? { placeholder: 'Optional', hint: 'How far the bit sticks out of the collet.' } : {};
    return h(LengthField, { ...hint, key, field: key, label: key === 'stickout' ? 'Stickout (optional)' : label, unit: suffix === 'mm' ? unit : '°', value, allowZero, optional, onChange, onValidity });
  };
  return [
    h(
      'label',
      { class: 'field', key: 'type' },
      h('span', null, 'Type'),
      h(
        'span',
        { class: 'select-wrap' },
        h(
          'select',
          {
            value: tool.type,
            'data-tool-field': 'type',
            onChange: (e: Event) => {
              const type = (e.currentTarget as HTMLSelectElement).value as ToolType;
              set({ type, geometry: geometryForType(g, type) });
            },
          },
          TOOL_TYPES.map((t) => h('option', { value: t, key: t }, TOOL_KINDS[t] ?? t)),
        ),
      ),
    ),
    ...shapeFields(tool.type).map((field: ShapeField) => {
      const { label, unit } = SHAPE_FIELD_LABELS[field];
      return input({ key: field, label, unit, value: g[field], allowZero: field === 'tipWidth', onChange: n => geo(field, n), optional: field === 'tipWidth' });
    }),
    input({ key: 'shank', label: 'Shank diameter', unit: 'mm', value: g.shank, allowZero: false, onChange: n => geo('shank', n) }),
    input({ key: 'stickout', label: 'Stickout', unit: 'mm', value: g.stickout, allowZero: false, onChange: n => geo('stickout', n), optional: true }),
  ];
}
