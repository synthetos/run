/** The bed's height in machine coordinates, as the drawing import asks for it. */
import { h, type ComponentChild } from 'preact';
import { numberInput } from '../workspace/views/numberField.ts';

export function BedTopField({ value, save }: { readonly value: number; readonly save: (z: number) => void }): ComponentChild {
  return h('label', { class: 'field' }, h('span', null, 'Bed top, machine Z'), h('span', { class: 'unit-input' },
    h('input', { ...numberInput({ value, save, step: 0.1, min: -100000 }), 'data-import': 'bed-top' }), h('i', null, 'mm')));
}
