/** The order of Analyze's cards, and which one a newly opened file starts on. Pure. */
import type { AdvisorRow } from '../../advisorModel.ts';
import type { ToolEntry } from '../../library.ts';
import { toolLabel } from '../../tools/displayName.ts';

/** Operations are numbered by position: two may share an id. */
export type Page = 'fixes' | 'machine' | 'details' | `op-${number}`;

export interface PageInputs {
  readonly blocked: boolean;
  readonly fixes: boolean;
  readonly advanced: boolean;
  readonly machineReady: boolean;
  /** Per operation, true when it needs the user to say which tool is in the spindle. */
  readonly needsTool: readonly boolean[];
}

export function pageOrder({ blocked, fixes, advanced, needsTool }: PageInputs): Page[] {
  return [
    ...(blocked || fixes ? ['fixes' as const] : []), 'machine',
    ...needsTool.map((_, i): Page => `op-${i}`), ...(advanced ? ['details' as const] : []),
  ];
}

export function startPage({ blocked, machineReady, needsTool }: PageInputs): Page {
  if (blocked) return 'fixes';
  const tool = needsTool.indexOf(true);
  if (tool >= 0) return `op-${tool}`;
  return machineReady && needsTool.length > 0 ? 'op-0' : 'machine';
}

/** The operation's name from the file, else its tool. */
export function operationTitle(row: AdvisorRow, tools: readonly ToolEntry[]): string {
  const { name, tool } = row.operation;
  return tool !== null && name === `Tool ${tool}` ? toolLabel(tool, tools) ?? name : name;
}
