import { sourceProblem } from '../../projects/jobSource.ts';
import { activeJob } from '../jobModel.ts';
import { duration } from '../jobUi.ts';
import type { PanelState } from './runPanelState.ts';
import { blockedFileNote } from '../blockingFindings.ts';
import { checkedText } from '../lineWords.ts';
import { usePublishNotes } from '../notes/usePublishNotes.ts';
import { zeroNote } from './zeroNote.ts';
import { Z_ZERO_TOO_HIGH, zeroTooHigh } from './zeroTooHigh.ts';
import type { Note } from '../notes/notes.ts';

export function blockedNote(report: NonNullable<PanelState['report']>): Note {
  const file = blockedFileNote(report.blocks)[0];
  if (file === undefined) return { id: 'file-check', topic: 'File', title: 'This file cannot run.', body: 'Review the G-code findings.', tone: 'warn' };
  return zeroTooHigh(report) ? { ...file, ...Z_ZERO_TOO_HIGH, link: { kind: 'step', step: 'zero', label: 'Go to Zero' } } : file;
}

function fileNotes({ report, mine, job, result }: PanelState, notes: Note[]): void {
  if (report !== null && mine && job !== null) {
    if (!report.blocked && sourceProblem(activeJob.value)) return;
    const checked = checkedText(job.total, result === null ? null : result.sourceLines.length, report.splits);
    notes.push(report.blocked
      ? blockedNote(report)
      : { id: 'file-check', topic: 'File', title: 'File checked.', body: `${(result?.fileLines ?? job.total).toLocaleString('en-US')} lines, about ${duration(report.seconds)}.`, detail: `${checked}.`, tone: 'info' });
  }
}

function travelNotes({ report }: PanelState, notes: Note[]): void {
  const finding = report?.travel?.confirm ?? null;
  if (finding !== null) {
    const past = finding.past;
    notes.push({ id: 'travel', topic: 'Travel', title: 'A move goes past the travel.', body: past === undefined || finding.line === null ? 'Run could not check the travel.' : `Line ${finding.line.toLocaleString('en-US')} moves ${past.axis} past its limit.`, detail: `${finding.text.charAt(0).toUpperCase()}${finding.text.slice(1)}.`, tone: 'warn', ...(finding.line === null ? {} : { link: { kind: 'line', line: finding.line } }) });
  }
}

export function useRunWarnings(panel: PanelState): void {
  const { s, state, zero, established, canHome, mine, job } = panel;
  // The explanations, as notes (Notes tab; owner, 2026-11-09): a short title, one plain sentence that says what it
  // means (no coordinate dumps), the full detail behind More.
  const notes: Note[] = [];
  fileNotes(panel, notes);
  if (s !== null && state.fileName !== null) notes.push(zeroNote(zero, established, canHome));
  if (s !== null && mine && job !== null && job.startModes !== null && job.startModes !== undefined) notes.push({ id: 'modes', topic: 'Board', title: `Board modes: ${s.boardModes.text}.`, body: job.startModes, tone: 'info' });
  travelNotes(panel, notes);
  usePublishNotes('run-step', notes);
}
