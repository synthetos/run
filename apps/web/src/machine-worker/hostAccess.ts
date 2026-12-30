import { guardFailure } from './settingGuard.ts';
import type { SessionExecutor } from '@synthetos/machine';
import { belowMinimum, type FirmwareReleases } from '@synthetos/protocol';
import type { HostRole } from './hostRole.ts';
import type { FlashService } from './flashService.ts';
import { denied } from './hostReplies.ts';
import { RPC_VERSION, refusal, type MachineReply, type MachineRequest } from './rpc.ts';

export function hostAccess(role: HostRole, session: SessionExecutor, flash: FlashService, releases: () => FirmwareReleases | null) {
  /** The old-firmware gate: a board below the signed list's minimum build for its hardware (WORKSPACE_FEATURES). */
  function oldFirmware(): { fb: number; minimumFb: number } | null {
    const id = session.snapshot.identity;
    if (id === null || typeof id.fb !== 'number' || typeof id.hv !== 'number') return null;
    const gate = belowMinimum(releases(), id.hv, id.fb);
    return gate.below && gate.minimumFb !== null ? { fb: id.fb, minimumFb: gate.minimumFb } : null;
  }

  /** A refusal when the post-flash lock or the old-firmware gate holds this request back, else null. */
  function locked(kind: 'motion' | 'job' | 'setting', setting?: { readonly key: string; readonly value: number }): MachineReply | null {
    const old = oldFirmware();
    if (old !== null) return refusal(kind === 'setting' ? 'settingWrite' : kind, 'denied', `This board runs firmware ${old.fb.toFixed(2)}, older than the minimum ${old.minimumFb.toFixed(2)} for its hardware. Update it first: jobs, jogging and settings changes stay locked until then.`);
    const why = flash.lockReason(kind, setting);
    return why === null ? null : refusal(kind === 'setting' ? 'settingWrite' : kind, 'denied', why);
  }

  async function writeSetting(request: Extract<MachineRequest, { kind: 'settingWrite' }>): Promise<MachineReply> {
    const reason = role.settingReason(flash, session);
    if (reason !== null) return refusal('settingWrite', 'denied', reason);
    if (request.guard.notFitted) {
      const ok = request.value === 0 && request.guard.expected[request.key] === 1 && !oldFirmware() &&
        await flash.disableUnfitted(request.key, () =>
          !oldFirmware() && role.settingReason(flash, session) === null && !guardFailure(session.snapshot, request.guard) &&
          session.writeSetting(request.key, 0, true).allowed);
      if (!ok) return refusal('settingWrite', 'denied', 'Check your limit switches. The update changed the switch settings.');
      return Object.freeze({ v: RPC_VERSION, ok: true, kind: 'settingWrite', id: session.snapshot.settingWrite?.id ?? 0 });
    }
    const blocked = locked('setting', { key: request.key, value: request.value });
    if (blocked !== null) return blocked;
    const stale = guardFailure(session.snapshot, request.guard);
    if (stale) return refusal('settingWrite', 'denied', stale);
    const decision = session.writeSetting(request.key, request.value);
    if (!decision.allowed) return denied('settingWrite', decision);
    return Object.freeze({ v: RPC_VERSION, ok: true, kind: 'settingWrite', id: session.snapshot.settingWrite?.id ?? 0 });
  }

  return { locked, oldFirmware, writeSetting };
}
