import type { LiftSetting } from './stopLift/types.ts';
import type { SessionEvent, SessionState } from './types.ts';

/** The choice for the lift after Stop job on this machine and board. */
export function liftBinding(dispatch: (event: SessionEvent) => void) {
  return (setting: LiftSetting): void => dispatch({ type: 'liftSetting', ...setting });
}

interface ProfileSession {
  readonly state: SessionState;
  request(intent: { intent: 'feedhold'; release: true }): unknown;
}

/** A profile selection carries no motion command. Retire a previous profile's jog immediately. */
export function profileBinding(session: ProfileSession, dispatch: (event: SessionEvent) => void) {
  return (epoch: number, board: string | null, sequence: number): void => {
    const before = session.state.rotary;
    dispatch({ type: 'rotary', epoch, board, sequence });
    if (before !== session.state.rotary && session.state.motion?.jog?.axes.a !== undefined) {
      session.request({ intent: 'feedhold', release: true });
    }
  };
}
