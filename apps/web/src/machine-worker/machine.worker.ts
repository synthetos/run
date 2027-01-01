/**
 * `machine.worker`: the dedicated worker that owns the serial link and the
 * read-only `MachineSession`, the single writer (ROADMAP P0-14, P1-02;
 * RUN_PLAN §5.1 rule 1, §5.4). It has no network code (RUN_PLAN §5.4) and
 * no account state (DECISIONS D1).
 *
 * Each message is one request (rpc.ts) with a reply port in `ports[0]`; the
 * answer goes back on that port, which is then closed, except after a
 * successful `subscribe`: that port stays open and receives the session
 * snapshots. Page pulses and profile facts use no reply port.
 *
 * The worker also holds the machine Web Lock while a port is open and
 * answers stop-class requests from any tab on the stop BroadcastChannel
 * (P1-06, stopService.ts).
 *
 * Synthetic `message` events are not filtered out (`isTrusted` is not
 * checked): only code already running inside this worker could dispatch
 * one, and such code has the worker's full power anyway. The fake-serial
 * Playwright test drives the worker that way (docs/testing/fake-serial.md).
 */
import { PHONE_CONTROL } from './pendant/controlSwitch.ts';
import { parseLiftMessage } from './liftMessage.ts';
import { sendReply } from './reply.ts';
import { releaseSource } from './releaseSource.ts';
import { MachineWorkerHost, realClock, workerPlatform } from './host.ts';
import { releaseFor } from './motionFlag.ts';
import { browserLocks, openStopChannel } from './stopChannel.ts';
import { workerOwner } from './ownerLock.ts';
import { MachineStopService } from './stopService.ts';
import { createTransportSource } from './transport.ts';

interface WorkerScope {
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}

// The signed approved-builds manifest, bundled (the worker has no network code). It is verified again
// before every connect, for this worker's own origin (approval.ts, P1-03).
const origin = (globalThis as unknown as { location: { origin: string } }).location.origin;
// Machine abilities match on staging and production. The server gates production Web Serial by run.connect;
// unknown origins remain read-only. Account state never enters this worker.
const host = new MachineWorkerHost(createTransportSource(), realClock(), workerPlatform(), { file: null, origin, releases: releaseSource({ postMessage: (message, transfer) => postMessage(message, { transfer }) }, origin) }, releaseFor(origin), undefined, PHONE_CONTROL);
const stops = new MachineStopService({
  session: host.session, onLock: host.lockChanged,
  channel: openStopChannel(),
  locks: browserLocks(),
  instance: crypto.randomUUID(),
  flashing: () => (host.flash.busy ? { boardId: host.flash.view?.boardId ?? null } : null),
  owner: workerOwner((globalThis as unknown as { name?: string }).name),
});
const pulse = host.session.watchPage();
host.flashListener = () => stops.sync();

function phoneBootstrap(event: MessageEvent) {
  const reply = event.ports[0];
  if (reply && event.data?.kind === 'pendant-port' && event.ports.length === 1 &&
      globalThis.location.hostname === 'staging.run.synthetos.com' && globalThis.location.protocol === 'https:') {
    // Arm/Hold dispatch is not installed yet. The stop path is unconditional.
    void stops.attachPhone(reply, PHONE_CONTROL && host.pendantLimits ? {
      device: host.session, reads: host.pendantLimits, now: () => performance.now(), wall: Date.now,
      indicator() {}, result() {},
    } : undefined);
    return true;
  }
  return false;
}

(globalThis as unknown as WorkerScope).addEventListener('message', (event) => {
  const reply = event.ports[0];
  if (reply === undefined) {
    const m = event.data;
    if (m?.kind === 'rotary' && Number.isSafeInteger(m.epoch) && Number.isSafeInteger(m.sequence)
      && m.sequence > 0 && (m.board === null || typeof m.board === 'string')) host.session.bindRotary(m.epoch, m.board, m.sequence);
    if (m?.kind === 'pagePulse' && Number.isSafeInteger(m.epoch) && Number.isSafeInteger(m.sequence)
      && m.sequence > 0 && typeof m.visible === 'boolean') pulse(m.epoch, m.sequence, m.visible);
    pageLeaves(m);
    bindLift(m);
    return;
  }
  handleRequest(event, reply);
});

function pageLeaves(message: { kind?: unknown } | null) {
  if (message?.kind === 'pageLeaving') stops.pageLeaving();
}

function bindLift(message: unknown) {
  const setting = parseLiftMessage(message);
  if (setting !== null) host.session.bindLift(setting);
}

function handleRequest(event: MessageEvent, reply: MessagePort) {
  if (!phoneBootstrap(event)) sendReply(host.handle(event.data, reply), reply, event.data);
}
