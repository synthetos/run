/**
 * Under the work zero picker (owner, 2026-11-09; OD-28): "Move it on the stock" X and Y (inward from a corner,
 * machine directions from the centre), "Zero is [ ] mm below the stock top" (or above the bottom), and the margins
 * from the cutting moves to the stock edges at the job's zero. Positive Z moves zero down from the top, or up from
 * the bottom. It edits the job's placement only; the file's coordinates never change.
 */
import { h, type ComponentChild } from 'preact';
import { inwardSigns, placementOffset, withOffset, type Job } from '../jobModel.ts';

import { ReadoutField } from './fields/ReadoutField.tsx';
import { executionLock } from '../fileBridge.ts';

type Edit = (change: (job: Job) => Job) => void;

/** "Zero is [ 2 ] mm below the stock top": the Z offset, for CAM set to the model top inside a thicker blank. */
export function ZeroDepth({ job, edit }: { readonly job: Job; readonly edit: Edit }): ComponentChild {
  const o = placementOffset(job);
  const top = job.placement.datum.height === 'top';
  return h(
    'label',
    { class: 'place-z', 'data-place': 'z-offset' },
    h('span', null, top ? 'Below top' : 'Above bottom'),
    h(
      'span',
      { class: 'unit-input' },
      h('input', {
        type: 'number',
        value: o.z,
        step: 0.1,
        'aria-label': top ? 'Zero depth below the stock top' : 'Zero height above the stock bottom',
        onChange: (e: Event) => {
          const input = e.currentTarget as HTMLInputElement;
          const n = Number.parseFloat(input.value);
          if (Number.isFinite(n) && Math.abs(n) <= 10000) edit((j) => withOffset(j, { ...placementOffset(j), z: n }));
          else input.value = String(o.z);
        },
      }),
      h('i', null, 'mm'),
    ),
  );
}

/** X/Y "Move it on the stock" and Z, for a point on the stock. */
export function PlaceOffset({ job, edit }: { readonly job: Job; readonly edit: Edit }): ComponentChild {
  const o = placementOffset(job);
  const signs = inwardSigns(job.placement.datum.corner);
  const set = (patch: Partial<{ x: number; y: number }>): void => edit((j) => withOffset(j, { ...placementOffset(j), ...patch }));
  return h(
    'div',
    { class: 'place-offset', 'data-setup': 'place-offset' },
    h('div', { class: 'job-wells', key: job.id }, (['x', 'y'] as const).map(axis =>
      h(ReadoutField, { key: axis, label: axis === 'x' ? 'Shift right' : 'Shift back', value: signs[axis]*o[axis], unit: 'mm', width: 98,
        min: -10000, max: 10000, step: 0.5, error: 'Enter a number between −10 000 and 10 000 mm.',
        disabled: executionLock.value !== null, save: n => set({ [axis]: signs[axis]*n }) })), h(ZeroDepth, { job, edit })),
    h('p', { class: 'fine' }, 'A minus moves the other way.'),
  );
}
