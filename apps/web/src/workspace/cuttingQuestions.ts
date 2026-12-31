import { toolDisplayName } from './tools/displayName.ts';
/**
 * Cutting advice asks the machine's missing facts together in one card (docs/design/ANALYZE.md §3), then each
 * operation's own inputs. Motion analysis never waits for any of these. Display only.
 */
import { COOLANT_KINDS } from '@synthetos/library';
import type { MachineProfile, ToolEntry } from './library.ts';

export const FRAMES: readonly (readonly [string, string])[] = [['hobby', 'Hobby'], ['medium', 'Medium'], ['rigid', 'Rigid']];
export const SPINDLES: readonly (readonly [string, string])[] = [['dial-router', 'Dial on the router'], ['pwm', 'The board (PWM)'], ['vfd', 'A VFD']];
export const OPERATION_KINDS:readonly (readonly [string, string])[] = [['slot', 'Slot'], ['pocket', 'Pocket'], ['adaptive', 'Adaptive'], ['profile', 'Profile'], ['finish', 'Finish'], ['drill', 'Drill'], ['v-carve', 'V-carve']];
// The same words as the machine's coolant output (MachineProfile.coolant), so the advice and the machine agree.
const COOLANT_NAMES: Readonly<Record<(typeof COOLANT_KINDS)[number], string>> = { none: 'None', air: 'Air', mist: 'Mist', flood: 'Flood' };
export const COOLANTS: readonly (readonly [string, string])[] = COOLANT_KINDS.map((k) => [k, COOLANT_NAMES[k]] as const);

/** The axis feeds the machine profile does not know. Its own limits always win. */
export function feedsNeeded(profile: MachineProfile): { readonly xy: boolean; readonly z: boolean } {
  const axes = profile.axes;
  return { xy: axes?.x?.maxFeed === undefined || axes.y?.maxFeed === undefined, z: axes?.z?.maxFeed === undefined };
}

export const spindleTools = (tools: readonly ToolEntry[]): readonly (readonly [string, string])[] =>
  tools.map((t) => [String(t.number), `T${t.number} · ${toolDisplayName(t.tool)}`]);
