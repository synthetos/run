import { reportedOffsets, TRAVEL_AXES } from '@synthetos/schema';
import { changeShown } from './changeShown.ts';
import { stepsCounted } from './inhibitedAxes.ts';
import type { LoadTicket } from './job/loadTicket.ts';
import { workZeroSet } from './positionCount.ts';
import { loadCheck } from './restOffset.ts';
import type { ChangeReceipt, PendingRead, ReadValue, SessionState } from './types.ts';
import { noteWorkZero } from './workZeros.ts';

type Tx = { s: SessionState; set(values: Partial<SessionState>): void };
type Change = NonNullable<SessionState['notices']['change']>;

/** The queued reads carry the same receipt object through writing and matching. A late,
 * skipped or unrelated GET cannot advance this sequence, even at the same clock tick. */
export function beginReceipt(t: Tx, tokens: readonly string[], text: string, at: number): ChangeReceipt {
  const pending: Change = { kind: 'pending', text: '', at };
  const values = { ...t.s.values };
  for (const token of tokens) delete values[token];
  const { posAt: _previous, ...live } = t.s.live;
  t.set({ values, live: { ...live, pos: {} }, notices: { ...t.s.notices, change: pending }, changeAnswers: {} });
  return { pending, tokens, text, epoch: t.s.epoch };
}

function valid(token: string, read: ReadValue): boolean {
  const v = read.value;
  if (read.status !== 0) return false;
  if (token === 'home' || token === 'coor') return typeof v === 'number' && Number.isFinite(v);
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  return ['x', 'y', 'z'].every(axis => Number.isFinite((v as Record<string, unknown>)[axis]));
}

export function failReadback(t: Tx, e: PendingRead, at: number, text?: string): false {
  if (e.receipt) failReceipt(t, e.receipt, at, text);
  return false;
}

/** The change is not verified. An open file was checked with offsets that may be old: all its reads are taken again. */
export function failReceipt(t: Tx, receipt: ChangeReceipt, at: number, text = 'Position not verified.'): void {
  if (receipt.pending !== t.s.notices.change || receipt.epoch !== t.s.epoch) return;
  const change: Change = { unverified: true, kind: 'failed', text, at };
  t.set({ changeAnswers: {}, notices: { ...t.s.notices, change } });
  checkAgain(t);
}

/** The rest of the read-back never comes: a change still waiting for it is not verified. */
export function endPendingChange(t: Tx, at: number): void {
  if (t.s.notices.change?.kind !== 'pending') return;
  const change: Change = { unverified: true, kind: 'failed', text: 'Position not verified.', at };
  t.set({ changeAnswers: {}, notices: { ...t.s.notices, change } });
}

function receiptText(batch: ChangeReceipt, answers: Readonly<Record<string, ReadValue>>): string {
  const before = batch.temporaryBefore;
  if (!batch.settingTemporary) return batch.text;
  // The batch has already verified XYZ. An absent or failed earlier read cannot prove no shift.
  const now = reportedOffsets(answers['g92']!.value)!;
  if (now.active) return batch.text;
  const prior = before && valid('g92', before) && reportedOffsets(before.value)!;
  const same = prior && TRAVEL_AXES.every(axis => prior.axes[axis] === now.axes[axis]);
  return same ? 'G92 was sent. Its value is 0, so nothing shifted.' : 'G92 was sent. Its value is 0.';
}

/** The whole read-back came and does not hold the change. Only for a selection does it show that the board never took it. */
function notShown(expected: ChangeReceipt['expected']): string | undefined {
  return expected?.token === 'coor' ? `G${String(53 + expected.value)} was not selected. Press again.` : undefined;
}

/** Publish groups together only after the last successful answer. */
export function acceptReadback(t: Tx, e: PendingRead, read: ReadValue): boolean {
  const batch = e.receipt;
  if (!batch) return true;
  const prior = t.s.changeAnswers;
  if (batch.pending !== t.s.notices.change || batch.epoch !== t.s.epoch ||
      batch.tokens[Object.keys(prior).length] !== e.token || !valid(e.token, read)) return failReadback(t, e, read.at);
  const answers = { ...prior, [e.token]: read };
  if (Object.keys(answers).length !== batch.tokens.length) {
    t.set({ changeAnswers: answers });
    return ['mpo', 'hom', 'pos', 'coor'].includes(e.token);
  }
  if (batch.expected !== undefined && !changeShown(batch.expected, answers)) return failReadback(t, e, read.at, notShown(batch.expected));
  // Capture the verified offset before any later report or external change.
  const change: Change = { kind: 'done', text: receiptText(batch, answers), at: read.at, ...(batch.zeroed ? { zeroed: batch.zeroed } : {}),
    ...(batch.settingWorkZero ? { workZero: verifiedPoint(answers['ofs'] as ReadValue) } : {}) };
  t.set({ changeAnswers: {}, values: { ...t.s.values, ...answers }, notices: { ...t.s.notices, change } });
  if (batch.positioned) stepsCounted(t, batch.positioned);
  if (batch.zeroed) workZeroSet(t, batch.zeroed);
  if (batch.settingWorkZero) noteWorkZero(t, batch.settingWorkZero, answers['ofs'] as ReadValue);
  recheckOffsets(t);
  return true;
}

function recheckOffsets(t: Tx) {
  // A loaded plan was checked with the old offsets. Re-run the existing
  // asynchronous check. Refresh all prep reads if a write retired the snapshot.
  // A tool stop belongs to Resume's own recheck, never to this path: it learns that the zero was read back.
  const job = t.s.job;
  if (!job) return;
  if (job.phase === 'toolChange') t.set({ job: { ...job, toolChange: { ...job.toolChange!, zeroRead: true } } });
  const refresh = job.phase !== 'ready' && job.phase !== 'blocked' && !job.axisReadings;
  checkAgain(t, refresh ? undefined : loadCheck(t.s, job.source));
}

/** An open file that does not run is checked again. Without a ticket every prep read comes first (jobOffsets.ts). */
export function checkAgain(t: Tx, check?: LoadTicket): void {
  const job = t.s.job;
  if (!job) return;
  const { phase } = job;
  const ended = phase === 'done' || phase === 'stopped' || phase === 'failed';
  if (phase !== 'ready' && phase !== 'blocked' && !ended) return;
  t.set({ job: { ...job, phase: 'loading', report: ended ? job.report : null, previousEnd: ended ? phase : undefined, check } });
}

// valid() has already checked all three coordinates. Leave other axes out of the plan.
function verifiedPoint(read: ReadValue) {
  const { x, y, z } = read.value as NonNullable<Change['workZero']>;
  return { x, y, z };
}
