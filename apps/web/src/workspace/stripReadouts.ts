import { h, type ComponentChild } from 'preact';
import type { StopBarView } from '../shell/SafetyBar.tsx';
import type { StripStatus } from './status.ts';

export function stripReadouts(status: StripStatus, stop: StopBarView | null): ComponentChild {
  const held = stop?.band === 'held';
  const pauseBand = stop?.band === 'pausing' || stop?.band === 'pause-no-answer' || stop?.band === 'paused-idle';
  const showReadouts = status.connected && !held && !pauseBand && status.readouts.length > 0;
  return showReadouts
    ? h(
        'div',
        { class: 'readouts', 'aria-label': 'Live readouts' },
        status.readouts.map((r) =>
          h(
            'div',
            { class: `readout ro-${r.label.toLowerCase()}${r.quiet === true ? ' is-off' : ''}`, title: r.title, key: r.label },
            h('span', null, r.label),
            h(
              'strong',
              { 'data-readout': r.label, title: r.unit === undefined || r.unit === '' ? r.value : `${r.value} ${r.unit}` },
              r.value,
              r.unit === undefined || r.unit === '' ? null : h('small', null, ` ${r.unit}`),
            ),
          ),
        ),
      )
    : null;
}
