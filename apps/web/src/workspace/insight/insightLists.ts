import { h, type ComponentChild } from 'preact';
import { duration } from '../jobUi.ts';
import { viewRequest } from '../boardNavigation.ts';
import { openToolNumber } from '../toolNumbers.ts';
import type { PlannerRows } from './plannerModel.ts';
import type { CuttingRows, Fix } from './cuttingModel.ts';

const n0 = (v: number): string => Math.round(v).toLocaleString('en-US');
const n3 = (v: number): string => v.toFixed(3);

function row(key: string, label: string, ...value: ComponentChild[]): ComponentChild {
  return h('li', { key, 'data-insight-row': key }, h('span', { class: 'insight-label' }, label), h('span', { class: 'insight-value' }, ...value));
}

export function plannerList(p: PlannerRows, age: string): ComponentChild {
  const b = p.buffer;
  return h(
    'ul',
    { class: 'rows insight-rows' },
    row(
      'buffer',
      'Buffer',
      b === null
        ? 'Not reported'
        : h(
            'span',
            { class: `planner-meter${b.starving ? ' starving' : ''}`, 'data-starving': b.starving ? 'true' : 'false' },
            h('span', { class: 'planner-bar', role: 'meter', 'aria-label': 'Planner blocks in use', 'aria-valuemin': 0, 'aria-valuemax': b.total, 'aria-valuenow': b.used }, h('i', { style: { width: `${(100 * b.used) / b.total}%` } })),
            h('span', { class: 'planner-count' }, `${b.used} of ${b.total}`),
            p.diagnosis != null ? h('span', { class: 'planner-warn' }, p.diagnosis) : b.starving ? h('span', { class: 'planner-warn' }, '⚠ Starving') : null,
          ),
    ),
    row('queued', 'Queued motion', p.queued === null ? (p.lines ? 'Not known' : 'None') : `about ${duration(p.queued.seconds)}${p.queued.mm === null ? '' : ` / ${n0(p.queued.mm)} mm`}`),
    p.lines === null ? null : row('lines', 'Lines', `sent ${n0(p.lines.sent)} · answered ${n0(p.lines.acked)} · ${p.lines.state} N${p.lines.executing === null ? '–' : n0(p.lines.executing)}`),
    row('age', 'Status reports', age),
  );
}

function follow(fix: Fix): void {
  if (fix.kind === 'tool') {
    openToolNumber(fix.number);
    viewRequest.value = 'tools';
  } else if (fix.kind === 'step') viewRequest.value = 'setup'; // the Job view at Stock & workholding
  else viewRequest.value = fix.view;
}

function chipRow(fz: CuttingRows['chipLoad'], unavailable: string): ComponentChild {
  if (fz === null) return row('chip', 'Chip load', unavailable);
  const range = fz.range;
  const rangeText = range === null ? '' : ` (${n3(range.min)}–${n3(range.max)})`;
  // Short (owner, 2026-11-10: "less is more"; OD-35): "✓ 0.033 mm/tooth", or the value with "⚠ light (0.019–0.031)".
  if (fz.verdict === 'ok') {
    return row('chip', 'Chip load', h('span', { class: 'insight-ok', 'data-verdict': 'ok', title: `In the band${rangeText}` }, `✓ ${n3(fz.value)} mm/tooth`));
  }
  // The warning takes the row's full width, so "⚠ light, rubbing risk (0.060–0.100)" stays on one line.
  const warn =
    fz.verdict === null
      ? null
      : h('span', { class: 'insight-warn', 'data-verdict': fz.verdict }, `⚠ ${fz.verdict}${fz.rubbing ? ', rubbing risk' : ''}${rangeText}`);
  return h('li', { key: 'chip', 'data-insight-row': 'chip' }, h('span', { class: 'insight-label' }, 'Chip load'), h('span', { class: 'insight-value' }, `${n3(fz.value)} mm/tooth`), warn);
}

function surfaceRow(surface: CuttingRows['surface'], unavailable: string): ComponentChild {
  if (surface === null) return row('surface', 'Surface speed', unavailable);
  return row('surface', 'Surface speed', `${n0(surface.value)} m/min`, surface.reference === null ? null : h('span', { class: 'insight-sub' }, surface.reference));
}

function toolRow(tool: CuttingRows['tool']): ComponentChild {
  if (tool === null) return null;
  return row('tool', 'Tool', `T${tool.number} · ${tool.name}`, h('span', { class: 'insight-sub' }, `${tool.diameter} mm · ${tool.flutes} ${tool.flutes === 1 ? 'flute' : 'flutes'}${tool.from === 'file' ? ' · from the file' : ''}`));
}

export function cuttingList(c: CuttingRows): ComponentChild {
  const spindleOff = c.spindle?.rpm === 0;
  const unavailable = spindleOff ? 'None while the spindle is off' : 'Not known';
  return h(
    'ul',
    { class: 'rows insight-rows' },
    toolRow(c.tool),
    row('spindle', 'Spindle', c.spindle === null ? 'Not known' : spindleOff ? 'Off' : `${n0(c.spindle.rpm)} rpm${c.spindle.from === 'file' ? ' (from the file)' : ''}`),
    c.feed === null ? row('feed', 'Feed', 'Not known') : row('feed', 'Feed', `${n0(c.feed.mmMin)} mm/min`, h('span', { class: 'insight-sub' }, c.feed.from === 'moving' ? 'moving' : 'programmed F')),
    c.tool === null ? null : chipRow(c.chipLoad, unavailable),
    c.tool === null ? null : surfaceRow(c.surface, unavailable),
    c.note === null ? null : h('li', { key: 'note', class: 'insight-note', 'data-insight-row': 'note' }, c.note),
    c.missing.map((m, i) =>
      h(
        'li',
        { key: `missing-${i}`, class: 'insight-missing', 'data-insight-row': 'missing' },
        h('span', null, m.text),
        m.fix === null ? null : h('button', { type: 'button', class: 'link', 'data-action': 'insight-fix', onClick: () => follow(m.fix as Fix) }, m.fix.label),
      ),
    ),
  );
}
