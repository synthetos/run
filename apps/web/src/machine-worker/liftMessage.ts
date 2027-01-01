/**
 * The page's choice for the lift after Stop job, as a message to its own worker (no reply). It names a choice, never a
 * move: the worker alone decides whether and when Z moves (SAFETY §4.4a Safe Z).
 */
import type { LiftChoice, LiftSetting } from '@synthetos/machine';
import { plainKeys } from './plainKeys.ts';
export type { LiftChoice, LiftOutcome, LiftSetting, LiftView } from '@synthetos/machine';

const KIND = 'liftSetting';
const KEYS = 'board,choice,epoch,kind,profile,revision,sequence';
const LONGEST_ID = 200;

export interface LiftMessage extends LiftSetting {
  readonly kind: typeof KIND;
}

export function liftMessage(setting: LiftSetting): LiftMessage {
  return { kind: KIND, ...setting };
}

/** The setting in `data`, or null when it is not exactly one. */
export function parseLiftMessage(data: unknown): LiftSetting | null {
  if (plainKeys(data) !== KEYS) return null;
  const { kind, epoch, board, profile, revision, sequence, choice } = data as Record<string, unknown>;
  if (kind !== KIND || !isId(board) || !isId(profile)) return null;
  if (!isCount(epoch) || !isCount(revision) || !isCount(sequence) || !isLiftChoice(choice)) return null;
  return { epoch, board, profile, revision, sequence, choice: typeof choice === 'string' ? choice : { z: choice.z } };
}

export function isLiftChoice(value: unknown): value is LiftChoice {
  if (value === 'automatic' || value === 'off') return true;
  return plainKeys(value) === 'z' && Number.isFinite((value as { z: unknown }).z);
}

const isId = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= LONGEST_ID;
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
