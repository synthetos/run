import { readStock, type Stock } from '@synthetos/library';
import { h, type ComponentChild } from 'preact';
import type { ProjectSetup } from './store.ts';

function drawing(stock: Stock): ComponentChild {
  const round = stock.shape === 'round';
  const width = round ? stock.diameter! : stock.width;
  const depth = round ? width : stock.depth;
  const scale = Math.min(180 / width, 120 / depth);
  const w = width * scale;
  const d = depth * scale;
  const x = (264 - w) / 2;
  const y = 30 + (120 - d) / 2;
  const across = (round ? '⌀' : '') + width + ' mm';
  const label = across + (round ? '' : ' × ' + depth + ' mm');
  return h('div', { class: 'stock-drawing' },
    h('h2', { class: 'tan-label' }, 'Stock'),
    h('svg', { viewBox: '0 0 264 166', role: 'img', 'aria-label': label },
      h('g', { fill: 'var(--blue-wash)', stroke: 'var(--blue)', 'stroke-width': 2 },
        round ? h('circle', { cx: 132, cy: 90, r: w / 2 }) : h('rect', { x, y, width: w, height: d })),
      h('path', { d: `M${x} ${y-10}h${w}m0 -4v8M${x} ${y-14}v8`, stroke: 'var(--muted)' }),
      h('text', { x: 132, y: y-15 }, across),
      !round && h('path', { d: `M${x-10} ${y}v${d}m-4 0h8M${x-14} ${y}h8`, stroke: 'var(--muted)' }),
      !round && h('text', { transform: `translate(${x-16} 90) rotate(-90)` }, depth + ' mm')),
    h('span', { class: 'mono' }, stock.thickness + ' mm thick'));
}

function toolsText(tools: ProjectSetup['tools']) {
  const first = tools[0];
  if (!first) return undefined;
  const prefix = first.number === undefined ? '' : 'T' + first.number + ' ';
  return prefix + first.name + (tools.length > 1 ? ' +' + (tools.length - 1) : '');
}

export function SetupFacts({ setup, choose, compact }: { setup: ProjectSetup; compact?: boolean; choose(): void }): ComponentChild {
  if (compact) {
    const fact = (name: string, value?: string) => h('div', null, h('small', null, name),
      h('strong', { title: value }, value ?? 'Not recorded'));
    return h('div', { class: 'compact-facts' },
      fact('Machine', setup.machine?.name), fact('Material', setup.material?.name),
      fact('Stock', setup.stock?.name), fact('Tools', toolsText(setup.tools)));
  }
  const stock = readStock(setup.stockSnapshot);
  function row(label: string, value?: string) {
    return h('div', { class: 'project-fact' },
      h('span', null, label),
      h('strong', { class: value ? '' : 'unset', title: value }, value ?? 'Not recorded'),
      h('button', { type: 'button', class: 'small quiet-link', onClick: choose }, value ? 'Change' : 'Choose'));
  }
  return h('div', { class: stock.ok ? 'project-facts drawn' : 'project-facts' },
    !stock.ok && h('h2', { class: 'tan-label' }, 'Setup'),
    h('div', { class: 'project-fact-list' },
      row('Machine', setup.machine?.name), row('Material', setup.material?.name),
      !stock.ok && row('Stock', setup.stock?.name), row('Tools', toolsText(setup.tools))),
    stock.ok && drawing(stock.value));
}
