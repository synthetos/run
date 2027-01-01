/**
 * What Start asks when the travel check needs you (OD-24): a move past the travel of an axis that is not homed (C41,
 * which also answers C36), or a travel that could not be checked (C40). The start's own words (C30) stand under it,
 * so there is one question and one Start (owner, 2026-12-31). Home the axis, start anyway (the confirmation), or
 * cancel. The registered texts are under Details.
 */
import { h, type ComponentChild } from 'preact';
import { c40, c41, c41ZeroFirst } from '@synthetos/safety';
import { selectFirstLabel } from '../zeroSystem.ts';
import type { TravelAsk } from './readyModel.ts';
import { ChoiceModal, Details, type Choice } from './ChoiceModal.ts';
import { travelPastText, travelUncheckedText } from './runCopy.ts';

export interface TravelModalProps {
  readonly ask: TravelAsk;
  /** The start's own words, and its tick when that is asked here. */
  readonly start?: ComponentChild;
  /** The start's registered texts, under the travel's in Details. */
  readonly texts?: readonly { readonly safety?: string; readonly text: string }[];
  /** Start anyway is off until everything Start needs is there. */
  readonly wait?: boolean;
  readonly onHome?: () => void;
  readonly onZero?: () => void;
  readonly onStart: () => void;
  readonly onCancel: () => void;
}

function words(ask: TravelAsk, zeroFirst: boolean) {
  if (ask.kind === 'unchecked') return { ...travelUncheckedText(ask.why), safety: 'C40', full: c40({ why: ask.why }) };
  const { title, body } = travelPastText(ask);
  return { title, body: zeroFirst ? `${body} ${c41ZeroFirst()}` : body, safety: 'C41',
    full: c41({ axis: ask.axis, line: ask.line, reach: ask.reach, limit: ask.limit, unit: ask.unit, more: ask.more }) };
}

/** While the board is in another system than the file cuts in, the system comes before the zero (SY-4). */
function zeroChoice(system: string | null): Pick<Choice, 'id' | 'label'> {
  return system === null ? { id: 'travel-zero', label: 'Set work zero first' } : { id: 'travel-select', label: selectFirstLabel(system) };
}

export function TravelModal({ ask, start, texts = [], wait = false, onHome, onZero, onStart, onCancel }: TravelModalProps): ComponentChild {
  const past = ask.kind === 'past';
  // The board's work zero is not the plan's: that is the likely cause, so setting it leads.
  const zeroFirst = past && ask.zeroFirst === true && onZero !== undefined;
  const { title, body, safety, full } = words(ask, zeroFirst);
  // Cancel on the left and the main button on the right, as in C30.
  const choices: Choice[] = [
    { id: 'travel-cancel', label: 'Cancel', onClick: onCancel },
    ...(past && onHome !== undefined ? [{ id: 'travel-home', label: `Home ${ask.axis}`, onClick: onHome }] : []),
    { id: 'travel-start', label: 'Start anyway', primary: !zeroFirst, disabled: wait, guarded: true, onClick: onStart },
    ...(zeroFirst ? [{ ...zeroChoice(ask.select ?? null), primary: true, onClick: onZero }] : []),
  ];
  return h(ChoiceModal, { onDismiss: onCancel, focusCancel: true, title, body, safety, details: h(Details, { texts: [{ safety, text: full }, ...texts] }), more: start, choices });
}
