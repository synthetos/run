import { isReadAllowed } from '@synthetos/schema';
import type { PendingRead, SessionState } from '../types.ts';

/** What a job's load reads, through the read allowlist: limits and modes per axis, every offset, the modal state, the defaults and `rxm`. */
export const JOB_PREP_TOKENS: readonly string[] = Object.freeze(['x', 'y', 'z', 'a', 'b', 'c', 'g54', 'g55', 'g56', 'g57', 'g58', 'g59', 'g92', 'g28', 'g30', 'mpo', 'ofs', 'coor', 'unit', 'dist', 'plan', 'admo', 'gpl', 'gun', 'gco', 'gdi', 'rxm']);

/** A loaded job always has an identified dialect. Read one consistent pass. */
export function prepReads(s: SessionState): PendingRead[] {
  return JOB_PREP_TOKENS.filter(tok => isReadAllowed(s.dialect!.id, tok)).map(token => ({ token, purpose: 'jobPrep' }));
}
