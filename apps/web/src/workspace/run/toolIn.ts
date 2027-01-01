/**
 * The bit of the file's first tool change that the start tick can name as already in the spindle (C42, SAFETY H74).
 * The session finds that change (report.firstTool) and checks it again at Start; the page adds what only it knows: the
 * tool table and what the file says about its tools. Pure.
 */
import { confirmedOff } from '../../machine-worker/outputState.ts';
import type { SnapshotMessage } from '../../machine-worker/rpc.ts';
import type { JobSnapshot } from '../jobUi.ts';
import { toolDisplayName } from '../tools/displayName.ts';
import type { TableTool, ToolMismatch } from '../toolMismatch.ts';

type SessionSnapshot = SnapshotMessage['snapshot'];

export interface ToolIn {
  readonly number: number;
  /** "T1, 3.175 mm 2-flute up-cut". */
  readonly name: string;
}

interface ToolInFacts {
  readonly report: JobSnapshot['report'];
  readonly s: SessionSnapshot | null;
  readonly tools: readonly TableTool[];
  readonly mismatches: readonly ToolMismatch[];
}

/** Null when Run stops for that change: no such change, outputs not known to be off, or a tool that is not certain. */
export function toolIn({ report, s, tools, mismatches }: ToolInFacts): ToolIn | null {
  const number = report?.firstTool?.tool;
  const entry = tools.find((t) => t.number === number);
  if (entry === undefined || !confirmedOff(s) || mismatches.some((m) => m.number === number)) return null;
  return { number: entry.number, name: `T${entry.number}, ${toolDisplayName(entry.tool)}` };
}

/** What Start sends for it: for this file and this connection only. Nothing when the tick did not name a tool. */
export function toolInConfirm(tool: ToolIn | null, ticked: boolean, s: SessionSnapshot | null, job: JobSnapshot | null) {
  if (tool === null || !ticked || s === null || job === null) return {};
  return { tool: { job: job.id, number: tool.number, epoch: s.epoch } };
}
