import { findingReason } from '@synthetos/safety';
/**
 * "Ready to start?" (owner, 2026-11-09): the Run step as one list, one line per item with a mark (✓ done, ! needs
 * you, ✕ blocked, … still checking), the one tick that confirms what applies, and what Start must ask first (the
 * travel question, C40 or C41). Pure: RunPanel.ts gathers the inputs and draws it.
 *
 * Nothing here decides for the machine. The session checks every start again (SAFETY §4.4a); this only keeps the page
 * honest about what Start will need, and never names a reason that is not the real one.
 */
import type { BlockActionId, ControlBlock } from '../controlBlock.ts';
import type { MissingTool } from '../views/check/verdict.ts';
import type { Mark, TickPart } from './runCopy.ts';
import type { ToolIn } from './toolIn.ts';
import type { ZeroLead } from './zeroLead.ts';
import { zeroTooHighText } from './zeroTooHigh.ts';

export type ReadyItemId = 'cut' | 'machine' | 'file' | 'zero' | 'position' | 'travel' | 'modes' | 'feeds' | 'tool' | 'spindle';

/** What an item's button does. Block actions reuse the Position panel's (ControlBlockCard.ts). */
export type ReadyActionId = BlockActionId | 'recheck' | 'connect' | 'verify' | 'home' | 'machine-zero' | 'analyze' | 'tools' | 'save-zero' | 'place' | 'edit-tool' | 'use-file-tool';

export interface ReadyItem {
  readonly comparison?: readonly string[];
  readonly id: ReadyItemId;
  readonly label: string;
  readonly mark: Mark;
  /** A few words. */
  readonly summary: string;
  readonly moreAboutModes?: readonly string[];
  readonly actions: readonly { readonly id: ReadyActionId; readonly label: string }[];
  /** The note in the Notes tab that says more, if any. */
  readonly note?: string;
}

/** A move past the travel of an axis that is not homed (C41), or a travel that could not be checked (C40). */
export type TravelAsk =
  | { readonly kind: 'past'; readonly axis: 'X' | 'Y' | 'Z' | 'A' | 'B' | 'C'; readonly line: number; readonly reach: number; readonly limit: number; readonly unit: 'mm' | '°'; readonly more: number; readonly text: string; readonly homeable: boolean; /** Only another work zero can help (travelHelp.ts). */ readonly toZero?: boolean } & Partial<ZeroLead>
  | { readonly kind: 'unchecked'; readonly why: string; readonly text: string };

export interface ReadyInput {
  readonly stockWarning?: string | null;
  readonly connected: boolean;
  /** The worker's jobs switch (bench and staging). */
  readonly jobsOn: boolean;
  /** The block the Position panel shows (read only, UNKNOWN, alarm, ...), with its real reason. */
  readonly block: ControlBlock | null;
  /** A passing reason Start must wait for (the connection being set up, a move running), or null. */
  readonly wait: string | null;
  readonly awaitingUnits?: boolean;
  readonly fileName: string | null;
  readonly check:
    | { readonly state: 'none' | 'checking' }
    | { readonly state: 'blocked'; readonly recheck?: boolean; readonly line: number | null; readonly message: string; readonly more: number; /** Only a lower Z zero is missing (zeroTooHigh.ts). */ readonly lowerZero?: boolean; /** A cut past travel in a file with several zeros: the system of that line. */ readonly system?: string | null; /** A cut past travel from the file's own zero (blockedZero.ts). */ readonly atZero?: boolean }
    | { readonly state: 'done'; readonly lines: number; readonly toolChanges: number; readonly seconds: number | null };
  /** Plan versus board work zero: `match`, `differs` (C31), `unknown` (not read), or null before connecting. */
  readonly zero: { readonly comparison?: readonly string[]; /** How far from the plan, null without one (zeroNote.ts). */ readonly distance?: string | null; readonly state: 'match' | 'differs' | 'unknown'; readonly comparable: boolean; readonly hasPlan?: boolean; /** X, Y and Z were zeroed here, in the system the file cuts in (cutZero.ts zeroedHere). */ readonly setHere?: boolean; /** The file has no single zero to compare. */ readonly several?: boolean } | null;
  /** Why the session refuses Start until a zero is set again (zeroAgain.ts), or null. */
  readonly zeroAgain?: string | null;
  /** All of X, Y and Z homed (or set), false when not, null when not known. */
  readonly homed: boolean | null;
  readonly homedBy: 'homing' | 'hand' | undefined;
  /** Homing is configured for some axis and the machine can move: Home is offered. */
  readonly canHome: boolean;
  /** Setup chose "No limit switches" for this machine (setupHoming.ts): Position offers Set machine zero, not Home. */
  readonly noSwitches?: boolean;
  /** The machine can take Set machine zero now (the Position panel's own control, C26). */
  readonly canSetZero?: boolean;
  /** The travel check: null until the file is checked; `fits` when nothing is asked. */
  readonly travel: null | { readonly kind: 'fits' } | TravelAsk;
  readonly modes: string | null;
  readonly modeBlock?: { readonly summary: string; readonly moreAboutModes: readonly string[]; readonly findings: readonly { readonly line: number; readonly message: string }[] } | null;
  /** The Analyze summary ("Feeds: within range", "Feeds: needs review in Analyze"). */
  readonly feeds: string;
  readonly toolSequence?: readonly number[];
  readonly spindle: { readonly starts: boolean; readonly speeds: string } | null;
  /** The override factors the board still holds, in %; null where it was not read. */
  readonly overrides?: { readonly feed: number | null; readonly spindle: number | null } | undefined;
  /** A tool whose size is not known, and the button that leads to it (check/verdict.ts). */
  readonly unknownTool?: Pick<NonNullable<MissingTool>, 'label' | 'way'> | null;
  /**
   * The file's tools against the tool table (workspace/toolMismatch.ts): the first mismatched T number and the row's
   * words ("T1 doesn't match the file."), or null. Never blocking: the board runs what the file says.
   */
  readonly toolMismatch?: { readonly number: number; readonly summary: string } | null;
  /** The bit of the first tool change, when the tick can name it as already in the spindle (C42, toolIn.ts). */
  readonly toolIn?: ToolIn | null;
}

export interface ReadyModel {
  readonly items: readonly ReadyItem[];
  /** What the one tick confirms (only the checks that apply). Empty before a file is ready. */
  readonly tick: readonly TickPart[];
  /** The bit the tick names (C42), or null: Run stops at the first tool change too. */
  readonly toolIn: ToolIn | null;
  /** A blocked or still-checking item: Start stays off. */
  readonly blocked: boolean;
  /** What Start asks before the start confirmation, or null. */
  readonly travelAsk: TravelAsk | null;
}

const fmtSeconds = (s: number): string => (s >= 3600 ? `about ${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, '0')} min` : `about ${Math.max(1, Math.round(s / 60))} min`);

const GO_TO_ZERO = { id: 'place', label: 'Go to Zero' } as const;

function machineItem(input: ReadyInput): ReadyItem | null {
  if (!input.connected) {
    if (input.block?.kind === 'observer') return { id: 'machine', label: 'Machine', mark: 'blocked', summary: `${input.block.title} ${input.block.lines.join(' ')}`, actions: [] };
    return { id: 'machine', label: 'Machine', mark: 'blocked', summary: 'Not connected.', actions: [{ id: 'connect', label: 'Connect' }] };
  }
  if (!input.jobsOn) return { id: 'machine', label: 'Machine', mark: 'blocked', summary: 'Running jobs isn’t on in this build.', actions: [] };
  const b = input.block;
  if (b !== null) {
    if (b.kind === 'unknown') return { id: 'machine', label: 'Machine', mark: 'blocked', summary: 'Position not verified.', actions: [{ id: 'verify', label: 'Check…' }] };
    // The title alone: the full reason is the Position panel's card, right beside the list.
    return { id: 'machine', label: 'Machine', mark: 'blocked', summary: b.title, actions: b.actions.map((a) => ({ id: a.id, label: a.label })) };
  }
  if (input.wait !== null) return { id: 'machine', label: 'Machine', mark: 'waiting', summary: input.wait, actions: [] };
  return null;
}

function fileItem(input: ReadyInput): ReadyItem {
  const c = input.check;
  if (input.awaitingUnits) return { id: 'file', label: 'File', mark: 'needs', summary: 'This looks like inches', actions: [] };
  if (input.fileName === null) return { id: 'file', label: 'File', mark: 'blocked', summary: 'Open a G-code file.', actions: [] };
  if (c.state === 'none' || c.state === 'checking') {
    // Behind a machine block nothing is checked yet: say when it will be, not "checking" forever.
    if (!input.connected) return { id: 'file', label: 'File', mark: 'needs', summary: 'Checked when you connect.', actions: [] };
    if (!input.jobsOn || input.block !== null) return { id: 'file', label: 'File', mark: 'needs', summary: 'Checked once the board can run jobs.', actions: [] };
    return { id: 'file', label: 'File', mark: 'waiting', summary: 'Checking with this board…', actions: [] };
  }
  if (c.state === 'blocked' && c.lowerZero) return { id: 'file', label: 'File', mark: 'blocked', summary: zeroTooHighText(), actions: [GO_TO_ZERO], note: 'file-check' };
  if (c.state === 'blocked') return blockedItem(c, input.modeBlock);
  if (c.state !== 'done') return { id: 'file', label: 'File', mark: 'waiting', summary: 'Checking with this board…', actions: [] };
  return { id: 'file', label: 'File', mark: 'done', summary: `Checked. ${c.lines.toLocaleString('en-US')} lines${c.seconds === null ? '' : `, ${fmtSeconds(c.seconds)}`}.`, actions: [], note: 'file-check' };
}

function blockedItem(c: Extract<ReadyInput['check'], { state: 'blocked' }>, modes: ReadyInput['modeBlock']): ReadyItem {
  const where = c.line === null ? '' : `Line ${c.line.toLocaleString('en-US')}${c.system ? ` (${c.system})` : ''}: `;
  const actions = [...(c.recheck ? [{ id: 'recheck', label: 'Check again' } as const] : []), ...(c.system || c.atZero ? [GO_TO_ZERO] : [])];
  const item = { id: 'file', label: 'File', mark: 'blocked', actions, note: 'file-check' } as const;
  if (!modes) return { ...item, summary: where + findingReason(c.message) + (c.more > 0 ? ` (+${c.more} more)` : '') };
  const other = modes.findings.map(b => {
    const prefix = b.line === c.line ? where : `Line ${b.line.toLocaleString('en-US')}: `;
    return prefix + findingReason(b.message);
  });
  // A failed load has a message but no report or source line.
  if (c.line === null) other.push(c.message);
  const count = other.length;
  const summary = modes.summary + (count ? ` +${count} other problem${count === 1 ? '' : 's'}` : '');
  return { ...item, summary, moreAboutModes: [...modes.moreAboutModes, ...other] };
}

/** `zeroRows`: what the list says of the zero. One Go to Zero is enough. */
function cutItem(input: ReadyInput, zeroRows: readonly ReadyItem[]): ReadyItem[] {
  if (!input.stockWarning) return [];
  const leadsToZero = zeroRows.some(row => row.actions.includes(GO_TO_ZERO));
  return [{
    id: 'cut', label: 'Cut', mark: 'needs', summary: input.stockWarning.replace(/^The cut goes /, 'Goes '),
    actions: leadsToZero ? [] : [GO_TO_ZERO],
  }];
}

function zeroItem(input: ReadyInput): ReadyItem[] {
  const z = input.zero;
  if (z === null) return [{ id: 'zero', label: 'Work zero', mark: 'needs', summary: 'Compared when you connect.', actions: [] }];
  if (z.state === 'match') return [{ id: 'zero', label: 'Work zero', mark: 'done', summary: 'Matches your plan.', actions: [], note: 'zero' }];
  if (z.state === 'unknown') return [{ id: 'zero', label: 'Work zero', mark: 'blocked', summary: 'Not read from the board yet.', actions: [], note: 'zero' }];
  // Without switches, before machine zero is set, there is nothing to compare: Position says what to do, and the
  // tick still names the board's work zero (C31). The same once X, Y and Z were zeroed here: Go to Zero cannot help.
  if (!z.comparable && z.several !== true && (input.noSwitches === true || z.setHere === true)) return [];
  return [differsItem(z)];
}

function differsItem(z: NonNullable<ReadyInput['zero']>): ReadyItem {
  const action: ReadyItem['actions'][number] = z.hasPlan === false && z.several !== true
    ? { id: 'save-zero', label: "Use the board's zero" }
    : GO_TO_ZERO;
  // Every zero of the file was set here: there is nothing left to do in the Zero step.
  const done = !z.comparable && z.several === true && z.setHere === true;
  return { id: 'zero', label: 'Work zero', mark: 'needs', comparison: z.comparable ? z.comparison ?? [] : [], summary: z.comparable ? z.distance ?? 'Not your plan’s.' :'Can’t compare.', actions: done ? [] : [action], note: 'zero' };
}

function positionItem(input: ReadyInput): ReadyItem {
  if (input.homed === null) return { id: 'position', label: 'Position', mark: input.connected ? 'waiting' : 'needs', summary: input.connected ? 'Reading…' : 'Read when you connect.', actions: [] };
  if (input.homed) return { id: 'position', label: 'Position', mark: 'done', summary: input.homedBy === 'hand' ? 'Set by hand.' : 'Homed.', actions: [] };
  // Without switches a hand-set machine zero is as far as it goes (the board still counts it as not homed, so C36 stays).
  if (input.noSwitches === true && input.homedBy === 'hand') return { id: 'position', label: 'Position', mark: 'done', summary: 'Set by hand.', actions: [] };
  if (input.noSwitches === true) return { id: 'position', label: 'Position', mark: 'needs', summary: 'Machine zero not set.', actions: input.canSetZero === true ? [{ id: 'machine-zero', label: 'Set machine zero' }] : [] };
  return { id: 'position', label: 'Position', mark: 'needs', summary: 'Not homed.', actions: input.canHome ? [{ id: 'home', label: 'Home' }] : [] };
}

function travelItem(input: ReadyInput): ReadyItem {
  const t = input.travel;
  if (t === null) return { id: 'travel', label: 'Travel', mark: input.connected && input.jobsOn && input.block === null && input.fileName !== null ? 'waiting' : 'needs', summary: 'Checked with the file.', actions: [] };
  if (t.kind === 'fits') return { id: 'travel', label: 'Travel', mark: 'done', summary: 'Every move fits.', actions: [] };
  if (t.kind === 'past') return { id: 'travel', label: 'Travel', mark: 'needs', summary: `Line ${t.line.toLocaleString('en-US')} goes past ${t.axis}.`, actions: t.homeable ? [{ id: 'home', label: `Home ${t.axis}` }] : t.toZero && zeroCanHelp(input) ? [GO_TO_ZERO] : [], note: 'travel' };
  return { id: 'travel', label: 'Travel', mark: 'needs', summary: 'Can’t be checked.', actions: [], note: 'travel' };
}

/** Not once it was set here while nobody knows where the machine is: set again, it gives the same answer (RW-4). */
function zeroCanHelp({ zero, homedBy }: ReadyInput): boolean {
  return zero?.setHere !== true || homedBy !== undefined;
}

/** The Tools row when the file's tools differ from the table's: the note's two buttons, never blocking. */
function toolMismatchItem(m: { readonly number: number; readonly summary: string }): ReadyItem {
  return { id: 'tool', label: 'Tools', mark: 'needs', summary: m.summary, actions: [{ id: 'edit-tool', label: `Edit T${m.number}` }, { id: 'use-file-tool', label: 'Use the file’s tool' }], note: `tool-mismatch/${m.number}` };
}

/** The row's words, then the override the board kept from an earlier job (Stop job does not reset it). */
function withOverride(summary: string, percent: number | null | undefined): string {
  return percent == null || percent === 100 ? summary : `${summary.replace(/\.$/, '')}. ${percent} % override still set.`;
}

function feedsItem({ feeds, overrides }: ReadyInput): ReadyItem {
  const review = /needs review|open a cutting file/.test(feeds);
  const summary = review ? 'Not checked. Optional.' : feeds.replace(/^Feeds: /,'').replace(/^./,c => c.toUpperCase());
  return { id: 'feeds', label: 'Feeds and speeds', mark: 'info', summary: withOverride(summary, overrides?.feed), actions: [{ id: 'analyze', label: 'Check feeds' }] };
}

function spindleItem({ spindle, overrides }: ReadyInput): ReadyItem[] {
  if (spindle?.starts !== true) return [];
  return [{ id: 'spindle', label: 'Spindle', mark: 'needs', summary: withOverride(`Run turns it on. ${spindle.speeds}.`, overrides?.spindle), actions: [] }];
}

/** `inSpindle`: the tick covers the first tool change, so the row counts only the ones Run stops for. */
function toolItems(input: ReadyInput, inSpindle: boolean): ReadyItem[] {
  if (input.unknownTool) return [{ id: 'tool', label: 'Tools', mark: 'needs', summary: input.unknownTool.label, actions: input.unknownTool.way ? [input.unknownTool.way] : [] }];
  if (input.toolMismatch != null) return [toolMismatchItem(input.toolMismatch)];
  if (input.check.state !== 'done') return [];
  const count = input.check.toolChanges - (inSpindle ? 1 : 0);
  if (!(count > 0)) return [];
  const pair = input.toolSequence;
  const which = pair?.length === 2 ? ', T'+pair[0]+' to T'+pair[1] : '';
  const summary = count === 1 ? '1 tool change'+which+'. Run stops for it.' : count+' tool changes. Run stops for each.';
  return [{ id: 'tool', label: 'Tools', mark: 'info', summary, actions: [] }];
}

/** What the one tick confirms: only what applies. C42 joins a tick that is shown anyway; alone it asks nothing. */
function tickParts(input: ReadyInput): TickPart[] {
  const homedNo = input.homed === false;
  // C41: a move past the travel of an axis that is not homed is asked at Start, and that one answer covers C36.
  const pastUnhomed = input.travel !== null && input.travel.kind === 'past' && homedNo;
  const before: TickPart[] = [
    ...(input.zero?.state === 'differs' ? (['workZero'] as const) : []),
    ...(homedNo && !pastUnhomed ? (['unhomed'] as const) : []),
  ];
  const spindle: TickPart[] = input.spindle?.starts === true ? ['spindle'] : [];
  const tool: TickPart[] = input.toolIn != null && before.length + spindle.length > 0 ? ['tool'] : [];
  return [...before, ...tool, ...spindle];
}

/**
 * The file and its zero. With a zero to set again that comes first, in place of the plan's comparison, and what was
 * worked out with the old zero (the travel, a Z zero that is too high, a cut past the edge) waits for the new one.
 */
function fileItems(input: ReadyInput): { readonly first: ReadyItem[]; readonly zero: ReadyItem[] } {
  const { zeroAgain, check } = input;
  if (!zeroAgain) {
    const rows = zeroItem(input);
    return { first: [fileItem(input), travelItem(input)], zero: [...rows, ...cutItem(input, rows)] };
  }
  const again: ReadyItem = { id: 'zero', label: 'Work zero', mark: 'blocked', summary: zeroAgain, actions: [GO_TO_ZERO] };
  return { first: check.state === 'blocked' && check.lowerZero ? [again] : [again, fileItem(input)], zero: [] };
}

function boardModeItems({ modes, modeBlock, check }: ReadyInput): ReadyItem[] {
  if (modeBlock && check.state === 'blocked' && !check.lowerZero) return [];
  if (modeBlock) return [{ id: 'modes', label: 'Board modes', mark: 'blocked', summary: modeBlock.summary, moreAboutModes: modeBlock.moreAboutModes, actions: [] }];
  return modes === null ? [] : [{ id: 'modes', label: 'Board modes', mark: 'done', summary: `${modes}.`, actions: [], note: 'modes' }];
}

/** The list and what Start needs, from what the page knows now. */
export function readyModel(input: ReadyInput): ReadyModel {
  const machine = machineItem(input);
  const tick = input.check.state !== 'done' || machine !== null || input.zeroAgain || input.modeBlock ? [] : tickParts(input);
  const inSpindle = tick.includes('tool');
  const { first, zero } = fileItems(input);
  const items: ReadyItem[] = [
    ...(machine === null ? [] : [machine]),
    ...first,
    ...boardModeItems(input),
    ...toolItems(input, inSpindle),
    feedsItem(input),
    positionItem(input),
    ...zero,
    ...spindleItem(input),
  ];
  const blocked = items.some((i) => i.mark === 'blocked' || i.mark === 'waiting');
  return { items, tick, toolIn: inSpindle ? input.toolIn ?? null : null, blocked, travelAsk: travelQuestion(input.travel) };
}

function travelQuestion(travel: ReadyInput['travel']): TravelAsk | null {
  return travel !== null && travel.kind !== 'fits' ? travel : null;
}
