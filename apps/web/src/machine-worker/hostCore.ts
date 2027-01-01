/**
 * What `machine.worker` does with each request (ROADMAP P0-14, P1-02;
 * RUN_PLAN §5.1 rule 1, §5.4). Kept apart from the worker entry so it is
 * unit-tested without a worker.
 *
 * The worker owns one read-only `MachineSession` (packages/machine), the
 * single writer. This file only translates requests into session calls and
 * session state into replies:
 * - `prepare` holds one unopened transport for at most 15 seconds. The window
 *   then confirms its original grant objects. A serial `open` needs that
 *   single-use preparation; it cannot enumerate and select a replacement.
 * - `open` connects the session to the port the window chose, through the
 *   build's transport source (transport.ts); the session opens it only
 *   through `GuardedTransport` and starts the probe with `{sr:null}`.
 *   On a mobile operating system (or ChromeOS, or an OS it cannot tell)
 *   `open` is refused before the transport source is asked, whatever
 *   `navigator.serial` offers (T-S77, RUN_PLAN §2.3). The window hides
 *   Connect there too; this is the check that does not depend on it.
 * - `close` is the session's Disconnect (decided by the allow-matrix).
 * - `intent` (Pause, Stop job, Spindle off, ackFault, acknowledge LOST) and
 *   `read` go straight to the session and are answered at once. No request
 *   ever waits behind another: a Pause is never queued behind an open or a
 *   close (SAFETY §4.4 step 1).
 * - `subscribe` keeps the reply port and posts the snapshot on it, at most
 *   once per `SNAPSHOT_INTERVAL_MS` (the last one is never dropped).
 *
 * Before every `open` the worker verifies the bundled, signed approved-builds
 * manifest for its own origin (approval.ts, P1-03) and the session classifies
 * against the result. Without a manifest, or when it does not verify, every
 * board is READ_ONLY.
 *
 * It holds no account or network state (DECISIONS D1).
 */
import { coordinates, workerJobRun } from './pendant/jobRun.ts';
import { hostAccess } from './hostAccess.ts';
import { restoreOver, update } from './hostFlash.ts';
import { openReply, missingPort, denied, workerState, SNAPSHOT_INTERVAL_MS, type SnapshotPort } from './hostReplies.ts';
import type { SessionExecutor } from '@synthetos/machine';
import type { HostRole } from './hostRole.ts';
import { browserBootloaderMarks, memoryBootloaderMarks, type BootloaderMarks } from './bootloaderMark.ts';
import { boundedMarks } from './boundedMarks.ts';
import { droView, lagThresholds, liveControlPlatform, type PortSelector, type Transport, type PlatformInfo, type SessionClock, type TransportSource } from '@synthetos/machine';
import type { LockState } from './machineLock.ts';
import { STOP_TEXT, PHASE_1_RELEASE, type Release } from '@synthetos/safety';
import type { FirmwareReleases } from '@synthetos/protocol';
import { approvalRecord, approvedBuildsFor, extraApprovals, releasesFor, type WorkerApproval, type TrustedBuild } from './approval.ts';
import { FlashService, type FlashBackupsMessage } from './flashService.ts';
import { RPC_VERSION, refusal, type FlashBackupsPost, type MachineReply, type MachineRequest } from './rpc.ts';
import { realClock, workerPlatform } from './hostPlatform.ts';
import { HomeRecords } from './homeRecords.ts';
import { JobRecords } from './jobRecords.ts';
import { JobStart } from './jobStart.ts';
import { flashAttachment } from './transcriptRpc.ts';
import { ZeroRecords } from './zeroRecords.ts';

export { denied, workerState, SNAPSHOT_INTERVAL_MS, type SnapshotPort } from './hostReplies.ts';
export { realClock, workerPlatform };

interface PreparedPort {
  readonly id: number;
  readonly port: PortSelector;
  readonly transport: Transport;
  readonly expires: number;
}
const PREPARATION_MS = 15_000;

export type { WorkerApproval } from './approval.ts';

// All window intents are stop or acknowledgement requests. The session still applies its own gates.
function observerRequest(request: MachineRequest): boolean {
  if (request.kind === 'motion') return ['jogRelease', 'spindleOff', 'coolantOff'].includes(request.command.op);
  return ['intent', 'read', 'status', 'subscribe', 'transcript', 'close', 'drift'].includes(request.kind);
}

// Even a local unload requires a jobs origin. H77 line-mode memory is a
// notification that the reducer ignores outside jobs releases.
function jobUnavailable(request: MachineRequest, release: Release): boolean {
  return request.kind === 'job' && request.command.op !== 'lineModeMemory' && release.jobs !== true;
}

/** What this tab, this release or a Start in progress refuses before anything else looks at it. */
function refusedFirst(request: MachineRequest, observer: boolean, release: Release, start: JobStart): MachineReply | null {
  if (observer && !observerRequest(request)) return refusal(request.kind, 'denied', STOP_TEXT.controlledElsewhere);
  if (jobUnavailable(request, release)) return refusal('job', 'denied', 'Not available in this release.');
  return start.refuse(request);
}

type OpenRequest =Extract<MachineRequest, { kind: 'open' }>;

export class MachineWorkerCore {
  readonly #coordinates = coordinates();
  readonly #homes = new HomeRecords();
  readonly #jobs: JobRecords;
  readonly #zeros: ZeroRecords;
  readonly #start: JobStart;
  readonly #source: TransportSource;
  readonly #clock: SessionClock;
  readonly #session: SessionExecutor;
  readonly #role: HostRole;
  readonly #platform: PlatformInfo | undefined;
  readonly #approval: WorkerApproval | null;
  readonly #release: Release;
  #preparationId = 0;
  #prepared: PreparedPort | null = null;
  #opening = false;
  #approved: PreparedPort | null = null;
  #subscriber: SnapshotPort | null = null;
  #lastPost = Number.NEGATIVE_INFINITY;
  #pending: number | null = null;
  #observer = false;

  readonly lockChanged: (state: LockState) => void;

  #trusted: readonly TrustedBuild[] = [];
  /** Called whenever the firmware update changes (the stop service keeps the machine lock during it). */
  flashListener: (() => void) | null = null;
  #releases: FirmwareReleases | null = null;
  readonly #flash: FlashService;
  readonly #access: ReturnType<typeof hostAccess>;

  /** `platform` is the worker's user agent (`workerPlatform`) unless a test passes one. */
  /**
   * `release`: the session's release, from the motion capability flag and the settings-write switch
   * (motionFlag.ts `releaseFor`): Phase 2 with settings writes on the bench and staging origins,
   * `PHASE_1_RELEASE` everywhere else (and by default).
   */
  constructor(role: HostRole, source: TransportSource, clock: SessionClock = realClock(), platform: PlatformInfo | undefined = workerPlatform(), approval: WorkerApproval | null = null, release: Release = PHASE_1_RELEASE, marks: BootloaderMarks = source.kind === 'serial' ? browserBootloaderMarks() : memoryBootloaderMarks()) {
    this.lockChanged = state => {
      this.#observer = state.kind === 'contended';
      this.#schedule();
    };
    this.#role = role;
    this.#source = source;
    this.#release = release;
    this.#approval = approval;
    this.#clock = clock;
    this.#jobs = new JobRecords(undefined, clock);
    this.#zeros = new ZeroRecords(undefined, clock);
    this.#start = new JobStart(this.#jobs, clock);
    this.#platform = platform;
    // The connect-time report configuration can persist settings without a page request.
    const canConfigure = () => !this.#observer && release.reports === true;
    this.#session = role.createSession({
      source: {
        kind: source.kind,
        request: async (selector) => {
          const approved = this.#approved;
          this.#approved = null;
          if (approved !== null) return clock.now() < approved.expires && JSON.stringify(approved.port) === JSON.stringify(selector) ? approved.transport : null;
          return source.kind === 'serial' ? null : source.request(selector);
        },
      },
      clock,
      release: { ...release, get reports() { return canConfigure(); } },
      ...(source.kind === 'fake' && source.liftBuilds !== undefined ? { liftBuilds: source.liftBuilds } : {}),
    });
    this.#flash = new FlashService({
      // Bounded: the flash service is busy (and holds the machine lock) until each call returns.
      marks: boundedMarks(marks, clock),
      session: this.#session,
      source,
      clock,
      releases: () => this.#loadReleases(),
      enabled: release.flash === true,
      authorizeBegin: begin => role.flashReason({ op: 'begin', ...begin }),
      onChange: () => {
        if (restoreOver(this.#flash)) this.#session.restoreEnded();
        this.flashListener?.();
        this.#schedule();
      },
      postBackups: (backups) => this.#postBackups(backups),
      approveTransport: async (port, transport) => {
        await this.#loadApprovals();
        this.#approved = { id: 0, port, transport, expires: clock.now() + PREPARATION_MS };
      },
    });
    this.#access = hostAccess(role, this.#session, this.#flash, () => this.#releases);
    void this.#loadReleases();
    // Push-driven state (SAFETY §4.2 as amended 2026-11-02): nothing here polls the board. The session reads the
    // full state once at connect, sets the status report list it needs, turns on the heartbeat, and from then on
    // the snapshot follows pushed reports.
    this.#session.subscribe(snapshot => { this.#coordinates(snapshot); this.#homes.observe(this.#session.state); this.#jobs.observe(this.#session.state); this.#zeros.observe(this.#session.state); this.#schedule(); });
  }

  /** The release this worker enforces (tests). */
  get release(): Release {
    return this.#release;
  }

  /** The session (tests and the snapshot posting). */
  get session(): SessionExecutor {
    return this.#session;
  }

  /**
   * Answers one message. Never rejects: every failure is a refusal reply.
   * `port` is the reply port, kept for `subscribe`.
   */
  handle(data: unknown, port?: SnapshotPort): Promise<MachineReply> {
    try {
      const request = this.#role.parse(data);
      if (request === null) return Promise.resolve(refusal('invalid', 'invalid-request', this.#role.invalidReason));
      const refused = refusedFirst(request, this.#observer, this.#release, this.#start);
      if (refused !== null) return Promise.resolve(refused);
      if (request.kind === 'motion' && request.command.op === 'home') {
        const check = this.#session.homeCheck;
        const decision = check.preview(request.command.axes);
        if (!decision) return Promise.resolve(refusal('motion', 'denied', 'The request was not decided.'));
        if (!decision.allowed) return Promise.resolve(denied('motion', decision));
        return this.#homes.dispatch({ current: () => this.#session.state, guard: check }, request.command.axes,
          () => this.#observer ? refusal('motion', 'denied', STOP_TEXT.controlledElsewhere) : this.#access.locked('motion'),
          () => this.#role.extra(request, this.#session, kind => this.#access.locked(kind)));
      }
      const decide = () => this.#role.extra(request, this.#session, (kind) => this.#access.locked(kind));
      if (request.kind === 'job' && request.command.op === 'start') {
        return this.#start.run(this.#session, () => (this.#observer ? null : decide()) ?? refusal('job', 'denied', STOP_TEXT.controlledElsewhere), request.command.stops);
      }
      const extra = decide();
      if (extra !== null) return Promise.resolve(extra);
      switch (request.kind) {
        case 'prepare': return this.#prepare(request.port);
        case 'open': return this.#open(request);
        case 'flash': return update(this.#role, this.#flash, this.#session, request.command);
        default: return this.#sessionRequest(request, port);
      }
    } catch (error) {
      return Promise.reject(error);
    }
  }

  async #prepare(port: PortSelector): Promise<MachineReply> {
    if (this.#opening) return refusal('prepare', 'unavailable', 'A connection is opening.');
    const platform = liveControlPlatform(this.#platform);
    if (!platform.allowed) return refusal('prepare', 'platform', platform.reason);
    if (this.#session.snapshot.base !== 'NOT_CONNECTED') return refusal('prepare', 'unavailable', 'disconnect before choosing another port');
    const id = ++this.#preparationId;
    this.#prepared = null;
    const expires = this.#clock.now() + PREPARATION_MS;
    try {
      const transport = await this.#source.request(port);
      if (transport === null || id !== this.#preparationId || this.#clock.now() >= expires || this.#session.snapshot.base !== 'NOT_CONNECTED') return refusal('prepare', 'unavailable', 'the granted ports changed or the selection expired');
      this.#prepared = { id, port, transport, expires };
      return Object.freeze({ v: RPC_VERSION, ok: true, kind: 'prepare', preparation: id });
    } catch {
      return refusal('prepare', 'unavailable', 'the granted ports could not be verified');
    }
  }

  #openRefusal(request: OpenRequest): MachineReply | null {
    const reason = this.#role.openReason(request);
    if (reason !== null) return refusal('open', 'denied', reason);
    const platform = liveControlPlatform(this.#platform);
    if (!platform.allowed) return refusal('open', 'platform', platform.reason);
    if (this.#opening || this.#session.snapshot.base !== 'NOT_CONNECTED') return denied('open', { allowed: false, reason: 'Already connected.', remedy: 'Disconnect first.', citation: 'SAFETY §3, one session per port; proposed H92' });
    return null;
  }

  #confirmSelection(request: OpenRequest, prepared: PreparedPort | null): MachineReply | null {
    if (this.#source.kind === 'serial' || request.preparation !== undefined) {
      if (prepared === null || request.preparation !== prepared.id || this.#clock.now() >= prepared.expires || JSON.stringify(prepared.port) !== JSON.stringify(request.port)) return refusal('open', 'unavailable', 'no confirmed port selection');
      this.#prepared = null;
      this.#approved = prepared;
    }
    if (this.#flash.busy) return refusal('open', 'unavailable', 'A firmware update is using the port.');
    return null;
  }

  async #open(request: OpenRequest): Promise<MachineReply> {
    const blocked = this.#openRefusal(request);
    if (blocked !== null) return blocked;
    this.#opening = true;
    const attempt = this.#preparationId;
    try {
      const prepared = this.#prepared;
      const refusalReason = this.#confirmSelection(request, prepared);
      if (refusalReason !== null) return refusalReason;
      let interruptedHomes, interruptedJobs, zeroRecords;
      try {
        interruptedHomes = await this.#homes.load();
        interruptedJobs = await this.#jobs.load();
        zeroRecords = await this.#zeros.load();
        const raw = this.#approved?.transport ?? await this.#source.request(request.port);
        this.#approved = null;
        if (attempt !== this.#preparationId) return refusal('open', 'unavailable', 'Connection cancelled.');
        if (raw === null) return missingPort(this.#source.kind);
        const checked = await this.#flash.guardConnect(request.port, raw, request.boardId ?? undefined);
        if (typeof checked === 'string') return refusal('open', 'unavailable', checked);
        if (attempt !== this.#preparationId) { await checked.close(); return refusal('open', 'unavailable', 'Connection cancelled.'); }
        this.#approved = { id: 0, port: request.port, transport: checked, expires: this.#clock.now() + PREPARATION_MS };
      } catch { return refusal('open', 'unavailable', 'Run could not read the board safety record.'); }
      this.#trusted = request.trusted ?? [];
      await this.#loadApprovals();
      if (attempt !== this.#preparationId) return refusal('open', 'unavailable', 'Connection cancelled.');
      if (this.#approved !== null) this.#approved = { ...this.#approved, expires: this.#clock.now() + PREPARATION_MS };
      const outcome = await this.#session.connect(request.port, { expectedDeviceId: request.boardId, unknown: request.previousSessionEnded, previousBoards: request.previousBoards, settledBoards: request.settledBoards, interruptedHomes, interruptedJobs, zeroRecords });
      if (this.#approved === prepared) this.#approved = null;
      return openReply(outcome);
    } finally { this.#opening = false; }
  }

  async #sessionRequest(request: MachineRequest, port?: SnapshotPort): Promise<MachineReply> {
    switch (request.kind) {
      case 'close':
        return this.#close();
      case 'intent': {
        const decision = this.#role.intent(this.#session, request.intent, request.press);
        return decision.allowed ? Object.freeze({ v: RPC_VERSION, ok: true, kind: 'intent' }) : denied('intent', decision);
      }
      case 'read': {
        const decision = this.#session.read(request.tokens);
        return decision.allowed ? Object.freeze({ v: RPC_VERSION, ok: true, kind: 'read' }) : denied('read', decision);
      }
      case 'settingWrite': return this.#access.writeSetting(request);
      case 'drift':
        if (request.resolved === true) this.#session.resolveDrift(request.epoch);
        else this.#session.reportDrift(request.epoch);
        return Object.freeze({ v: RPC_VERSION, ok: true, kind: 'drift' });
      case 'subscribe':
        if (port === undefined) return refusal('subscribe', 'invalid-request', 'subscribe needs a reply port');
        this.#subscriber = port;
        this.#post();
        return Object.freeze({ v: RPC_VERSION, ok: true, kind: 'subscribe' });
      case 'transcript': {
        const out = await this.#session.transcript.read(request.report);
        if (!out.ok) return refusal('transcript', 'unavailable', out.reason);
        const flash = flashAttachment(this.#flash, request.report);
        return Object.freeze({ v: RPC_VERSION, kind: 'transcript', ...out, ...(flash === null ? {} : { flash }) });
      }
      case 'status':
        return Object.freeze({
          v: RPC_VERSION,
          ok: true,
          kind: 'status',
          status: Object.freeze({ source: this.#source.kind, state: workerState(this.#session.snapshot), session: this.#session.snapshot }),
        });
      default: return refusal('status', 'denied', 'This page only updates firmware.');
    }
  }

  /**
   * Disconnect. While the flash service only waits (for a banner, or for the bootloader in recovery) the wait ends
   * first, the port and the lock are released and the mark stays; no session was connected, so that is the whole
   * Disconnect. During an update that writes it is refused.
   */
  async #close(): Promise<MachineReply> {
    // No update running: the close starts in this turn, as before (a Pause sent next meets a closing link).
    const flash = this.#flash.busy ? await this.#flash.freeForDisconnect() : 'free';
    if (flash === 'busy') return refusal('close', 'unavailable', 'A firmware update is using the port. Let it finish.');
    const closing = this.#session.disconnect();
    ++this.#preparationId;
    await this.#flash.closeBootloader();
    this.#prepared = null;
    const abandoned = this.#approved;
    this.#approved = null;
    if (this.#opening) await abandoned?.transport.close();
    const decision = await closing;
    return decision.allowed || flash === 'stopped' ? Object.freeze({ v: RPC_VERSION, ok: true, kind: 'close' }) : denied('close', decision);
  }

  /** Verifies the signed manifest now (its validity window uses this clock) and hands it to the session. */
  async #loadApprovals(): Promise<void> {
    const approval = this.#approval;
    if (approval === null) return;
    const now = new Date();
    const outcome = await (approval.verify ?? ((file, origin, at) => approvedBuildsFor(file, { origin, now: at })))(approval.file, approval.origin, now).catch(() => null);
    if (outcome === null) return;
    const releases = await this.#loadReleases();
    const approved = extraApprovals(outcome.approved, { flasher: this.#release.flash === true, releases, simulated: this.#source.kind === 'fake', trusted: this.#trusted });
    this.#session.useApprovedBuilds(approved, `${approvalRecord(outcome)}; ${approved.builds.length - outcome.approved.builds.length} from the release list and trusted builds`);
  }

  /** This worker's verified release list (bundled; verified for its own origin, with its own clock). */
  async #loadReleases(): Promise<FirmwareReleases | null> {
    const approval = this.#approval;
    if (approval === null) return null;
    const now = new Date();
    const releases = approval.releases !== undefined ? await approval.releases(now).catch(() => null) : approval.releasesFile === undefined ? null : await releasesFor(approval.releasesFile, approval.origin, now);
    this.#releases = releases;
    return releases;
  }

  #postBackups(backups: FlashBackupsMessage): void {
    try {
      // The same reply port as the snapshots; the page tells the two apart by `kind`.
      const post: FlashBackupsPost = Object.freeze({ v: RPC_VERSION, kind: 'flashBackups', backups });
      (this.#subscriber as unknown as { postMessage(m: FlashBackupsPost): void } | null)?.postMessage(post);
    } catch {
      this.#subscriber = null;
    }
  }

  /** The flash service (tests). */
  get flash(): FlashService {
    return this.#flash;
  }

  /** Posts now if the interval has passed, otherwise once at its end (with the snapshot current then). */
  #schedule(): void {
    if (this.#subscriber === null || this.#pending !== null) return;
    const wait = this.#lastPost + SNAPSHOT_INTERVAL_MS - this.#clock.now();
    if (wait <= 0) {
      this.#post();
      return;
    }
    this.#pending = this.#clock.setTimeout(() => {
      this.#pending = null;
      this.#post();
    }, wait);
  }

  #post(): void {
    if (this.#pending !== null) {
      this.#clock.clearTimeout(this.#pending);
      this.#pending = null;
    }
    this.#lastPost = this.#clock.now();
    try {
      const snapshot = this.#session.snapshot;
      const now = this.#clock.now();
      const job = snapshot.job;
      const jobElapsedMs = job === null || job.startedAt === null ? null : Math.max(0, (job.endedAt ?? now) - job.startedAt);
      this.#subscriber?.postMessage(
        Object.freeze({
          v: RPC_VERSION,
          kind: 'snapshot',
          snapshot,
          dro: droView(snapshot, now),
          lag: Object.freeze(lagThresholds(snapshot)),
          observer: this.#observer,
          outputStops: this.#release.motion,
          motion: !this.#observer && this.#release.motion,
          settingsWrites: !this.#observer && this.#release.settings === true,
          jobs: !this.#observer && this.#release.jobs === true,
          jobElapsedMs,
          stops: this.#session.homeCheck.stops,
          jobRun: workerJobRun(this.#session),
          revision: this.#coordinates(snapshot),
          flasher: !this.#observer && this.#release.flash === true,
          flash: this.#flash.view,
          postFlash: this.#flash.postFlash,
          oldFirmware: snapshot.base === 'NOT_CONNECTED' ? null : this.#access.oldFirmware(),
          simulated: this.#source.kind === 'fake',
        }),
      );
    } catch {
      // A closed port: the window went away. Nothing in the machine path depends on it.
      this.#subscriber = null;
    }
  }
}
