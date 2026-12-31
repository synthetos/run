import { boardText } from '@synthetos/safety';
import type { LiveView } from './model.ts';

type Snapshot = NonNullable<LiveView['message']>['snapshot'];

function boardFamily(s: Snapshot): string {
  return s.classification?.dialectId?.startsWith('g2') === true ? 'g2core' : 'TinyG';
}

/** The board as a person reads it: "TinyG v8 · 450.01 · SIM-EN-0001". `firmware` false leaves the version out. */
export function boardLabel(view: LiveView, firmware = true): string {
  const s = view.message?.snapshot ?? null;
  const id = s?.identity ?? null;
  if (s === null || s.base === 'NOT_CONNECTED') return 'No board connected';
  const family = boardFamily(s);
  const parts: string[] = [];
  parts.push(id?.hv === undefined ? family : `${family} v${boardText(String(id.hv))}`);
  if (firmware && typeof id?.fb === 'number') parts.push(`firmware ${id.fb.toFixed(2)}`);
  const boardId = boardText(id?.id);
  if (boardId !== '') parts.push(boardId);
  return parts.join(' · ');
}
