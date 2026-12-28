import { sanitizeSteps } from '@synthetos/safety';
import { resumeTravel } from '../jobTravel.ts';
import { activeSystem } from '../motion/model.ts';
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
  return resumeTravel(s, j, activeSystem(s), state => sanitizeSteps(j.source.text, dialect(state), {
    start: liveStart(state), motion: liveMotion(state), c22: j.source.c22,
  }));
}
