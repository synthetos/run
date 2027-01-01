import { h, type ComponentChild } from 'preact';
import type { StopBarView } from '../shell/SafetyBar.tsx';
import type { StripStatus } from './status.ts';

function whole(value:string, unit?:string) {
  const suffix=' rpm commanded';
  const commanded=value.endsWith(suffix);
  const number=commanded ? value.slice(0,-suffix.length) : value;
  const units=commanded ? 'rpm' : unit;
  return [
    h('b',{class:'whole-value'},number),
    units ? h('small',null,' '+units) : null,
    commanded ? h('i',null,' commanded') : null,
  ];
}

export function stripReadouts(status: StripStatus, stop: StopBarView | null): ComponentChild {
  // A Pause's words take the values' place. The program's own stop has no words here (MachineStrip.ts holdBand).
  const held = stop?.band === 'held' && stop.programStop !== true;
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
              whole(r.value,r.unit),
            ),
          ),
        ),
      )
    : null;
}
