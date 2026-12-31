/** The numbers the drawing import asks for: scale, height, and the bed's height in machine coordinates. */
import { h, type ComponentChild } from 'preact';
import { numberInput } from '../workspace/views/numberField.ts';

interface NumberProps {
  readonly label: string;
  readonly unit: string;
  readonly name: string;
  readonly value: number;
  readonly step: number;
  readonly min: number;
  readonly save: (value: number) => void;
}

export function DrawingNumber({ label, unit, name, ...number }: NumberProps): ComponentChild {
  return h('label', { class: 'field' }, h('span', null, label), h('span', { class: 'unit-input' },
    h('input', { ...numberInput(number), 'data-import': name }), h('i', null, unit)));
}

export function BedTopField({ value, save }: Pick<NumberProps, 'value' | 'save'>): ComponentChild {
  return h(DrawingNumber, { label: 'Bed top, machine Z', unit: 'mm', name: 'bed-top', value, step: 0.1, min: -100000, save });
}
