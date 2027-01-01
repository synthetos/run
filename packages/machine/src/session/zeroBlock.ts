/**
 * Why Start or Go to zero may not go on while a saved work zero is open (openZeros.ts): only the axes that are used,
 * and the system when it is not the one the board is in or more than one is used. Two systems with the same open axes
 * are named together, else the first one only: the next shows once it is done.
 *
 * Pure. The session refuses by it, and the page shows it.
 */
import type { UsedZeros } from '@synthetos/safety';
import { axisOff } from './homedAxes.ts';
import type { OpenZeros, ZeroAxis } from './liveState.ts';
import { inhibitedReasons } from './inhibitedAxes.ts';
import { activeSystem } from './motion/model.ts';
import { SYSTEMS, ZERO_AXES } from './openZeros.ts';
import type { JogAxis, JobReportSummary, SessionState } from './types.ts';
import { withShiftedZeros } from './zeroUnderG92.ts';

export interface ZeroBlock {
  readonly text: string;
  /** 1 = G54 .. 6 = G59. */
  readonly systems: readonly number[];
  readonly axes: readonly ZeroAxis[];
}

const CAUSES = [['restart', 'The board restarted. '], ['doubt', 'The position was in doubt. ']] as const;

interface Use { readonly systems: readonly number[]; readonly axes: readonly string[] }

const listed = (names: readonly string[]): string => [names.slice(0, -1).join(', '), names.at(-1)].filter(Boolean).join(' and ');

/** The axes of `system` that are used and open. */
function openIn(zeros: OpenZeros, uses: readonly Use[], system: number): readonly ZeroAxis[] {
  return ZERO_AXES.filter((axis) => zeros[system]?.[axis] !== undefined && uses.some((u) => u.systems.includes(system) && u.axes.includes(axis)));
}

function blockFor(s: SessionState, uses: readonly Use[]): ZeroBlock | null {
  const zeros = withShiftedZeros(s);
  const used = SYSTEMS.filter((system) => uses.some((u) => u.systems.includes(system)));
  const open = used.map((system) => ({ system, axes: openIn(zeros, uses, system) })).filter(({ axes }) => axes.length > 0);
  const [first] = open;
  if (first === undefined) return null;
  const { axes } = first;
  const systems = open.filter((other) => String(other.axes) === String(axes)).map(({ system }) => system);
  const cause = CAUSES.find(([why]) => axes.some((axis) => zeros[first.system]?.[axis] === why))?.[1] ?? '';
  const where = used.length === 1 && first.system === activeSystem(s) ? '' : ` in ${listed(systems.map((system) => `G${53 + system}`))}`;
  return { text: `${cause}Set ${listed(axes.map((axis) => axis.toUpperCase()))} zero${where} again.`, systems, axes };
}

/** A system that was not read can be any of them. */
const systemsOf = (system: UsedZeros['system']): readonly number[] => (system === null ? SYSTEMS : [Number(system.slice(1)) - 53]);

/** What keeps the checked file from starting, or null. A turning axis counts only while the board moves it. */
export function startBlock(s: SessionState, report: JobReportSummary | null | undefined): ZeroBlock | null {
  const still = axisOff(s, 'a') ? 'a' : null;
  return blockFor(s, (report?.zeros ?? []).map(({ system, axes }) => ({ systems: systemsOf(system), axes: axes.map((axis) => axis.toLowerCase()).filter((axis) => axis !== still) })));
}

/** What keeps the machine from going to the zero of these axes in the active system, or null. */
export function goBlock(s: SessionState, axes: readonly JogAxis[]): ZeroBlock | null {
  const active = activeSystem(s);
  return blockFor(s, [{ systems: active === null ? SYSTEMS : [active], axes }]);
}

/** What the page sees. */
export interface CountView {
  /** "It hasn't moved" can still be taken. */
  readonly trusted: boolean;
  readonly zeros: OpenZeros;
  /** What keeps the loaded file from starting. */
  readonly start: ZeroBlock | null;
  /** Current Start refusals, distinct from the history below. */
  readonly inhibitedReasons?: ReturnType<typeof inhibitedReasons>;
  /** The axes that were inhibited since their position was last established (inhibitedAxes.ts); absent without one. */
  readonly inhibited?: readonly string[];
}

export function countView(s: SessionState): CountView {
  const { check, inhibited } = s.positionCount;
  const reasons = inhibitedReasons(s);
  return {
    trusted: check === undefined, zeros: withShiftedZeros(s), start: startBlock(s, s.job?.report),
    ...(inhibited?.length ? { inhibited } : {}),
    ...(reasons.length ? { inhibitedReasons: reasons } : {}),
  };
}
