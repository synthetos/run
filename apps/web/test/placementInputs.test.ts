import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it, vi } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { placementOffset, SEED_JOB, type Job } from '../src/workspace/jobModel.ts';
import { liveWorkZero } from '../src/workspace/liveZero.ts';
import { field } from '../src/workspace/views/numberField.ts';
import { centreCut, actLine } from '../src/workspace/views/zero/zeroProblem.ts';
import { PlacePanel } from '../src/workspace/views/PlacePanel.ts';
import { JobBedEditor, JobSetupPanel } from '../src/workspace/views/SetupView.tsx';
import { all, byAttr, one, root, text, type El } from './tree.ts';

function change(el: El, value: string) {
  if (el.props.onChange === undefined) {
    (el.props.onInput as (event: unknown) => void)({ currentTarget: { value } });
    (el.props.onBlur as () => void)();
    return;
  }
  (el.props.onChange as (event: unknown) => void)({ currentTarget: { value } });
}

function checkField(section: El, name: string, step: number, min: number) {
  const label = one(section, el => el.tag === 'label' && text(el) === name + 'mm', name);
  const input = one(label, el => el.tag === 'input');
  expect(input.props).toMatchObject({ type: 'text', inputmode: min < 0 ? 'text' : 'decimal', step, min });
  return input;
}

it('shows the default unit and increment and accepts the inclusive minimum', () => {
  const update = vi.fn();
  const input = checkField(root(field('Stock', 1, update)), 'Stock', 0.5, 0);
  change(input, '-0.5');
  change(input, '0');
  expect(update.mock.calls).toEqual([[0]]);
});

it('keeps bed, stock and fixture dimensions and signed corners in millimetres', () => {
  // Supply the hook context for JobSetupPanel while retaining the actual input props.
  const panels: El[] = [];
  renderToString(h(() => {
    panels.push(root(h(JobBedEditor, null)));
    panels.push(root(h(JobSetupPanel, { step: 'stock', locked: false })));
    return null;
  }, null));
  const section = (name: string) => one(panels[name === 'bed' ? 0 : 1]!, byAttr('data-setup-section', name));
  checkField(section('bed'), 'Width', 1, 1);
  checkField(section('bed'), 'Depth', 1, 1);
  checkField(section('bed'), 'Bed top, machine Z', 0.1, -100000);
  expect(one(section('stock'), byAttr('data-setup', 'past-edge')).props.role).toBe('status');
  checkField(section('stock'), 'Thickness', 0.05, 0.1);
  checkField(section('stock'), 'X', 1, -10000);
  checkField(section('stock'), 'Y', 1, -10000);

});

function placement(initial = SEED_JOB) {
  let job = initial;
  const edit = (apply: (j: Job) => Job) => { job = apply(job); };
  return {
    draw: () => {
      const panels: El[] = [];
      renderToString(h(() => {
        panels.push(root(h(PlacePanel, { job, edit, advanced: true, travel: null })));
        return null;
      }, null));
      return panels[0]!;
    },
    job: () => job,
  };
}

it('does not save rejected X, Y and depth edits to the last placement', () => {
  const place = placement();
  const inputs = () => all(one(place.draw(), byAttr('data-setup', 'place-offset')), el => el.tag === 'input');
  for (const input of inputs()) change(input, '5');
  for (const input of inputs()) {
    for (const value of ['', '-10001', '10001']) {
      const saved = place.job();
      change(input, value);
      expect(place.job()).toBe(saved);
      expect(placementOffset(saved)).toEqual({ x: 5, y: 5, z: 5 });
    }
  }
});

it('edits signed X and Y on the stock, ignoring either value below the minimum', () => {
  const place = placement();
  const section = one(place.draw(), byAttr('data-setup', 'place-offset'));
  const x = checkField(section, 'Shift right', 0.5, -10000);
  const y = checkField(section, 'Shift back', 0.5, -10000);
  const preventDefault = vi.fn();
  (x.props.onKeyDown as (event: unknown) => void)({ key: 'ArrowUp', shiftKey: true, preventDefault });
  expect(preventDefault).not.toHaveBeenCalled();
  change(x, '-10000');
  change(y, '-2.5');
  change(x, '-10001');
  change(y, '-10001');
  expect(placementOffset(place.job())).toMatchObject({ x: -10000, y: -2.5 });
});

it('offers a fitting stock point only in stock mode, even with a live machine zero', () => {
  const savedFile = currentFile.value;
  const savedZero = liveWorkZero.value;
  const bytes = new TextEncoder().encode('G21 G90\nG0 X-10 Y-10\nG1 X10 Y10 F600\n');
  const preview = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result;
  const place = placement();
  try {
    currentFile.value = { name: 'centred.nc', bytes, preview };
    liveWorkZero.value = { x: 2, y: 3, z: 4 };
    const stock = place.draw();
    expect(one(stock, byAttr('class', 'zero-pick'))).toBeDefined();
    expect(text(one(stock, byAttr('data-place', 'mismatch')))).toContain('The cut goes');
    const useFit = byAttr('data-action', 'place-use-fit');
    expect(text(one(stock, useFit))).toBe('Centre the cut');
    expect(all(stock, byAttr('data-action', 'place-machine-zero'))).toHaveLength(0);
    const machine = placement({ ...SEED_JOB, placement: { ...SEED_JOB.placement, zeroFrom:'machine', plannedZero: { x:2,y:3,z:4 } } }).draw();
    expect(text(one(machine, byAttr('data-job', 'planned-zero')))).toBe('X 2.00 · Y 3.00 · Z 4.00');
    expect(all(machine, byAttr('class', 'zero-pick'))).toHaveLength(0);
    expect(all(machine, useFit)).toHaveLength(0);
    expect(text(machine)).toContain('Zero set on the board. The plan uses it.');
    (one(place.draw(), useFit).props.onClick as () => void)();
    expect(place.job().placement.datum.corner).toBe('center');
    expect(placementOffset(place.job()).x).toBe(0);
    // The plan is now centred but the board has not moved its zero.
    expect(all(place.draw(), useFit)).toHaveLength(0);
    expect(all(place.draw(), byAttr('data-place', 'mismatch'))).toHaveLength(1);
    liveWorkZero.value = null;
    expect(all(place.draw(), byAttr('data-place', 'mismatch'))).toHaveLength(0);
  } finally {
    currentFile.value = savedFile;
    liveWorkZero.value = savedZero;
  }
});

it('snaps within 0.05 mm but names the original corner for a real shift', () => {
  const {width,depth} = SEED_JOB.setup.stock;
  const near = centreCut(SEED_JOB,{x:width/2-0.04, y:depth/2});
  expect(near.placement.datum.corner).toBe('center');
  expect(placementOffset(near).x).toBe(0);
  const far = centreCut(SEED_JOB,{x:width/2-0.06, y:depth/2});
  expect(actLine(far)).toMatch(/^Jog the tool to the blue point on your real stock, [\d.]+ mm right and [\d.]+ mm back of the front-left corner, then press Zero on the XYZ row in Position\.$/);
  expect(actLine(SEED_JOB)).toBe('Jog the tool to the blue point on your real stock, then press Zero on the XYZ row in Position.');
});
