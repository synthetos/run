import type { HostRole } from './hostRole.ts';
import { RPC_VERSION, refusal, type MachineReply } from './rpc.ts';
import type { SessionExecutor } from '@synthetos/machine';
import type { FlashService, FlashReply } from './flashService.ts';
import type { PostFlashPhase } from './flashTypes.ts';
import type { FlashCommand } from './rpc.ts';

function flashCommand(flash: FlashService, session: SessionExecutor, c: FlashCommand): Promise<FlashReply> | FlashReply {
  switch (c.op) {
    case 'checkFlash': {
      const decision = session.flashDecision();
      return decision.allowed ? { ok: true } : { ok: false, message: decision.reason };
    }
    case 'begin':
      return flash.begin(c);
    case 'backupsSaved':
      return flash.backupsSaved(c.sha256);
    case 'cancel':
      return flash.cancel();
    case 'recover':
      return flash.recover();
    case 'reconnect':
      return flash.reconnect();
    case 'startFirmware':
      return flash.startFirmware();
    case 'bootloaderHardware':
      return flash.bootloaderHardware(c.hv);
    case 'compare':
      return flash.compare();
    case 'restorePositionVerify': return verifyPosition(flash, session);
    case 'switchCheckDone':
      return flash.switchCheckDone();
    case 'dismiss':
      return flash.dismiss();
    case 'lock':
      flash.restoreLock(c.boardId, c.baseline);
      return { ok: true };
  }
}
/** The phases in which settings may be written after an update, with everything that moves locked. */
const WRITING: ReadonlySet<PostFlashPhase | undefined> = new Set(['restoreRequired', 'switchCheck']);

/** Nothing of the update is left to do: the session asks about the position now, if it still has to. */
export function restoreOver(flash: FlashService): boolean {
  const phase = flash.postFlash?.phase;
  return phase === undefined || phase === 'clear';
}

/** "I've checked the machine": for writing the settings back. The position stays as unknown as it was. */
function verifyPosition(flash: FlashService, session: SessionExecutor): FlashReply {
  const post = flash.postFlash;
  if (!WRITING.has(post?.phase) || post?.boardId !== session.snapshot.identity?.id) return { ok: false, message: 'Restore confirmation is offered only for this board’s required restore.' };
  const decision = session.request({ intent: 'positionVerify', forRestore: true });
  return decision.allowed ? { ok: true } : { ok: false, message: decision.reason };
}

export async function update(role: HostRole, flash: FlashService, session: SessionExecutor, command: FlashCommand): Promise<MachineReply> {
  const reason = role.flashReason(command);
  if (reason !== null) return refusal('flash', 'denied', reason);
  const reply = await flashCommand(flash, session, command);
  return reply.ok ? Object.freeze({ v: RPC_VERSION, ok: true, kind: 'flash' }) : refusal('flash', 'denied', reply.message);
}
