import { h, type ComponentChild, type RefObject } from 'preact';
import type { ReportKind } from './state.ts';
import { firmwareTarget, REPORT_TARGETS, type ReportTargetId } from './targets.ts';

interface KindOption {
  readonly id: ReportKind;
  readonly title: string;
  readonly detail: string;
}

const KINDS: readonly KindOption[] = [
  { id: 'run', title: 'run isn’t working right', detail: 'Something in this app: a view, the preview, a check, the connection flow.' },
  { id: 'firmware', title: 'The firmware did something wrong', detail: 'The controller answered, moved or stopped in a way it should not have.' },
  { id: 'question', title: 'I have a question, or I’m not sure', detail: 'How to do something, or whether something is a problem at all.' },
  { id: 'hardware', title: 'A board hardware fault', detail: 'A driver, input or output on the board itself. Symptoms only.' },
];

export function targetFor(kind: ReportKind, firmware: 'tinyg' | 'g2core'): ReportTargetId {
  if (kind === 'run') return 'run';
  if (kind === 'firmware') return firmware;
  return 'forum';
}

export function destinationText(id: ReportTargetId): string {
  const t = REPORT_TARGETS[id];
  return t.kind === 'issues' ? `Opens a new issue on ${t.label} (GitHub, public)` : 'Opens a new discussion on the Synthetos forum';
}

interface TriageProps {
  readonly kind: ReportKind | null;
  readonly setKind: (kind: ReportKind) => void;
  readonly firmware: 'tinyg' | 'g2core';
  readonly setFirmware: (firmware: 'tinyg' | 'g2core') => void;
  readonly dialect: string | null;
  readonly first: RefObject<HTMLElement | null>;
}

export function reportTriage({ kind, setKind, firmware, setFirmware, dialect, first }: TriageProps): ComponentChild {
  return h(
    'div',
    { class: 'report-triage' },
    h('p', { class: 'report-lead' }, 'Pick what fits best. It decides where the report goes; nothing is sent until you open the link.'),
    h(
      'div',
      { class: 'triage-grid', role: 'radiogroup', 'aria-label': 'Kind of problem' },
      KINDS.map((k, i) =>
        h(
          'button',
          {
            type: 'button',
            role: 'radio',
            key: k.id,
            class: 'triage-card',
            'aria-checked': kind === k.id ? 'true' : 'false',
            'data-report-kind': k.id,
            ref: i === 0 ? first : undefined,
            onClick: () => setKind(k.id),
          },
          h('strong', null, k.title),
          h('span', null, k.detail),
          h('small', { class: 'triage-dest' }, k.id === 'firmware' ? (firmwareTarget(dialect) === null ? 'Opens a new issue on synthetos/TinyG or synthetos/g2core' : destinationText(firmwareTarget(dialect) as ReportTargetId)) : k.id === 'hardware' ? 'The forum: hardware repositories are private' : destinationText(targetFor(k.id, firmware))),
        ),
      ),
    ),
    kind === 'firmware'
      ? h(
          'div',
          { class: 'firmware-pick', role: 'radiogroup', 'aria-label': 'Firmware' },
          h('span', null, dialect === null ? 'Which firmware?' : `This board runs ${dialect}.`),
          (['tinyg', 'g2core'] as const).map((f) =>
            h('label', { key: f, class: 'pick' }, h('input', { type: 'radio', name: 'report-firmware', value: f, checked: firmware === f, onChange: () => setFirmware(f) }), f === 'tinyg' ? 'TinyG' : 'g2core'),
          ),
        )
      : null,
  );
}
