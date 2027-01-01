/** Workspace host binds the full session and command adapters at import time. */
import { environmentForOrigin } from '@synthetos/protocol';
import { pendantReads } from './pendant/limits.ts';
import { MachineWorkerCore } from './hostCore.ts';
import { workspaceRole } from './workspaceRole.ts';
import type { MachineSession } from '@synthetos/machine';
import type { HostOptions, HostRole } from './hostRole.ts';
export { realClock, workerPlatform, workerState, SNAPSHOT_INTERVAL_MS } from './hostCore.ts';
export type { SnapshotPort, WorkerApproval } from './hostCore.ts';
export class MachineWorkerHost extends MachineWorkerCore {
  readonly pendantLimits?: ReturnType<typeof pendantReads>;
  constructor(...[source, clock, platform, approval, release, marks, phoneControl]: [...HostOptions, phoneControl?: boolean]) {
    const role: HostRole = phoneControl ? {
      ...workspaceRole,
      createSession: options => workspaceRole.createSession({ ...options, phoneControl }),
    } : workspaceRole;
    super(role, source, clock, platform, approval, release, marks);
    if (environmentForOrigin(approval?.origin ?? '') === 'staging') this.pendantLimits = pendantReads(this.session);
  }
  override get session(): MachineSession { return super.session as MachineSession; }
}
