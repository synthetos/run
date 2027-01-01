import { sanitizeSteps, type OffsetsAtChange, type Wcs } from '@synthetos/safety';
import { resumeTravel } from '../jobTravel.ts';
import type { ZeroedChange } from '../toolZeroTypes.ts';
import type { SessionIntent, SessionState } from '../types.ts';
import type { LoadTicket } from './loadTicket.ts';
import { liveMotion, liveStart } from './model.ts';
import { dialect } from './shared.ts';

type ResumeTicket = Extract<LoadTicket, { purpose: 'resume' }>;
type Travel = { readonly refusal: string | null; readonly note: string | null };
const checked = Symbol('completed travel check');
type Resume = Extract<SessionIntent, { intent: 'resume' }>;

// A private receipt on a fresh intent. No RPC field can supply a travel decision.
export function checkedRequest(ticket: ResumeTicket, travel: Travel): Resume {
  const request = { intent: 'resume' as const, spindleRestart: ticket.spindleRestart, [checked]: { ticket, travel } };
  return request;
}

export function receipt(request: Resume) {
  return (request as Resume & { [checked]?: { ticket: ResumeTicket; travel: Travel } })[checked];
}

export function resumeSteps(s: SessionState) {
  const j = s.job!;
  return resumeTravel(s, j, (state, change) => sanitizeSteps(j.source.text, dialect(state), {
    start: liveStart(state), motion: liveMotion(state), c22: j.source.c22, rezero: rezeroOf(state, change),
  }));
}

/** The offsets read back after the zero, in the units of Start (jobTravel.ts has refused anything else). */
function rezeroOf(state: SessionState, { line, system, offsets, resumed }: ZeroedChange): OffsetsAtChange {
  const code = `G${53 + system}` as Wcs;
  const { wcsOffsets, g92 } = liveStart({ ...state, values: { ...state.values, ...offsets } });
  return { line, system: code, z: wcsOffsets![code]!.Z!, g92: g92!.offsets, ...(resumed === undefined ? {} : { resumed }) };
}
