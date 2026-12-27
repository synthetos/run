import { useCallback } from 'preact/hooks';
import { w5 } from '@synthetos/safety';
import { duration } from '../jobUi.ts';
import { useNoteAction } from '../notes/noteActions.ts';
import type { PanelState } from './runPanelState.ts';
import { blockedFileNote } from '../blockingFindings.ts';
import { checkedText } from '../lineWords.ts';
import { usePublishNotes } from '../notes/usePublishNotes.ts';
import { zeroNote } from './zeroNote.ts';
import type { Note } from '../notes/notes.ts';

function fileNotes({ report, mine, job, result }: PanelState, notes: Note[]): void {
  if (report !== null && mine && job !== null) {
    const checked = checkedText(job.total, result === null ? null : result.sourceLines.length, report.splits);
    notes.push(report.blocked
      ? (blockedFileNote(report.blocks)[0] ?? { id: 'file-check', topic: 'File', title: 'This file cannot run.', body: 'Review the G-code findings.', tone: 'warn' })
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
  const { s, state, zero, established, canHome, mine, job, ui, setModal, hv } = panel;
  // The explanations, as notes (Notes tab; owner, 2026-11-09): a short title, one plain sentence that says what it
  // means (no coordinate dumps), the full detail behind More.
  const notes: Note[] = [];
  fileNotes(panel, notes);
  if (s !== null && state.fileName !== null) notes.push(zeroNote(zero, established, canHome));
  if (s !== null && mine && job !== null && job.startModes !== null && job.startModes !== undefined) notes.push({ id: 'modes', topic: 'Board', title: `Board modes: ${s.boardModes.text}.`, body: job.startModes, tone: 'info' });
  travelNotes(panel, notes);
  // W5 once, the approved short text with its fire risk (OD-32); the start confirmation shows it again at Start.
  if (state.fileName !== null && ui.connected) notes.push({ id: 'stay', topic: 'Running a job', title: 'Stay at the machine.', body: w5({ distanceMm: Math.round(job?.queuedBoundMm ?? 0) || 50, seconds: 5 }).replace(/^WARNING — /, ''), tone: 'warn', safety: 'W5' });
  // A note's Home button opens Home's own confirmation (C4) here.
  const homeAll = useCallback(() => setModal({ home: { kind: 'home', axes: hv.configured } }), [hv.configured.join(',')]);
  useNoteAction('home', canHome ? homeAll : null);
  usePublishNotes('run-step', notes);
}
