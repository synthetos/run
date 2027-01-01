import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { boardText, w11 } from '@synthetos/safety';
import { signalText } from '../../../shell/signal.tsx';
import { PHASE_WORDS } from '../../../firmware/FlashViews.tsx';
import type { FlashView } from '../../../machine-worker/flashService.ts';
import { fills, stepOf, timeLeft, type Sample } from './updateSteps.ts';

function Estimate({ flash }: { flash: FlashView }) {
  const [samples, setSamples] = useState<Sample[]>([]);
  const { done, of } = flash;
  useEffect(() => {
    const sample = { done, of, at: performance.now() };
    setSamples(previous => {
      const first = previous[0];
      if (!first || first.of !== of || done < (previous.at(-1)?.done ?? 0)) return [sample];
      return [first, sample];
    });
  }, [done, of]);
  const seconds = timeLeft(samples);
  return seconds === null ? null : h('span', null, 'About ' + seconds + ' s left');
}

function ring(fractions: number[]) {
  return h('svg', { class: 'fw-ring', viewBox: '0 0 100 100', 'aria-hidden': true },
    fractions.map((fraction, index) => h('g', { key: index, transform: 'rotate(' + (index * 90 - 88) + ' 50 50)' },
      [1, fraction].map((v, i) => h('circle', { key: i, cx: 50, cy: 50, r: 44, pathLength: 360, fill: 'none',
        stroke: i === 0 ? 'var(--rule)' : 'var(--blue)', 'stroke-width': 8, 'stroke-dasharray': (86 * v) + ' 360' })))));
}

function details(flash: FlashView) {
  const pages = flash.of > 0 && (flash.phase === 'write' || flash.phase === 'verify');
  return h('small', null, PHASE_WORDS[flash.phase], pages ? ' · page ' + flash.done + ' of ' + flash.of : '');
}

function progress(flash: FlashView, step: number, to: string, advanced: boolean) {
  const names = ['Back up your settings and firmware', 'Write ' + to, 'Check every page', 'Restart and reconnect'];
  const fractions = fills(flash);
  return h('div', { class: 'fw-progress' }, ring(fractions),
    h('div', null, h('ol', null, names.map((name, i) => {
      const active = i + 1 === step;
      const complete = i + 1 < step;
      const bar = active && step < 4 && flash.of > 0;
      return h('li', { key: name, 'aria-current': active ? 'step' : undefined },
        h('span', { class: 'fw-dot', 'aria-hidden': true }, complete ? '✓' : i + 1), name,
        h('span', null, complete ? 'Done' : bar ? Math.round((fractions[i] ?? 0) * 100) + '%' : ''),
        bar && h('progress', { value: fractions[i], max: 1, 'aria-label': name }),
        active && advanced && details(flash));
    })),
    h('div', { class: 'fw-eta' }, step === 1 ? 'Usually about 2 minutes' : null,
      (flash.phase === 'write' || flash.phase === 'verify') && h(Estimate, { key: flash.id + flash.phase, flash }))));
}

interface Props { flash: FlashView; advanced: boolean; cancel: () => void; file?: string | undefined }

function footer({ flash, cancel }: Props, step: number) {
  if (flash.cancelling) return h('span', { role: 'status' }, 'Stopping');
  if (step !== 1) return "Writing has started. It can't be stopped now.";
  // Recovery carries the previous write latch. It still prevents cancellation.
  if (flash.wrote) return null;
  return [h('span', null, 'Nothing is written yet.'), flash.canCancel !== false &&
    h('button', { type: 'button', class: 'small', 'data-action': 'flash-cancel', onClick: cancel }, 'Cancel')];
}

export function UpdateProgress(props: Props) {
  const { flash, advanced, file } = props;
  const step = stepOf(flash.phase);
  if (step === null) return null;
  const to = flash.target.fb?.toFixed(2) ?? boardText(flash.target.label);
  const from = flash.board?.fb?.toFixed(2);
  const sha = flash.target.sha256;
  return h('section', { class: 'fw-sheet', 'data-region': 'firmware-update', 'data-flash-phase': flash.phase },
    h('div', { class: 'fw-body' },
      h('div', { class: 'fw-progress-title' }, h('h2', null, 'Updating to ' + to), from && h('span', null, from + ' → ' + to)),
      progress(flash, step, to, advanced),
      h('p', { class: 'flash-danger', 'data-safety': 'W11' }, ...signalText(w11())),
      advanced && h('p', { class: 'fine' }, 'Flashing ' + boardText(file ?? flash.target.label) + ' · sha256 ' + sha.slice(0, 4) + '…' + sha.slice(-4))),
    h('div', { class: 'fw-foot' }, footer(props, step)));
}
