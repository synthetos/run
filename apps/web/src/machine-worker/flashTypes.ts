import type { SessionExecutor, PortSelector, SessionClock, Transport, TransportSource } from '@synthetos/machine';
import type { FirmwareReleases } from '@synthetos/protocol';
import type { SettingValue } from '@synthetos/schema';
import type { FlashSourceRequest } from './flashSource.ts';
import type { BootloaderMarks } from './bootloaderMark.ts';
import type { BannerWaitView } from './bannerWait.ts';
import type { FlashBackupsMessage } from './backupsWait.ts';

/**
 * The silent wait for a fresh firmware-ready banner after the exit, and after Start firmware (Connect on a marked
 * board: BANNER_WAIT_MS in bannerWait.ts). 30 s: the first boot after an update can be slow. When the EEPROM layout
 * changed, the firmware loads its defaults and writes them before its banner (owner's 449.01 → 450.06 update ran
 * past the old 10 s). The rule stays: nothing is sent until a banner arrives; no banner in 30 s is a failure.
 */
export const FIRMWARE_BANNER_MS = 30_000;
/** Longest `.hex` text the page may pass. */
export const MAX_HEX_TEXT = 2 * 1024 * 1024;

export type { FlashSourceRequest } from './flashSource.ts';

export interface FlashBegin {
  readonly source: FlashSourceRequest;
  readonly hex: string;
  readonly sha256: string;
  /** `saved`: the token-by-token settings backup is stored; `unreadable`: this firmware cannot be read that way. */
  readonly settingsBackup: 'saved' | 'unreadable';
  /** The settings backup's tokens: the post-flash baseline (null when unreadable). */
  readonly backupAt?: string;
  readonly backupUnit?: number | null;
  readonly baseline: Readonly<Record<string, number | string>> | null;
  /** Recovery: the board has no application; enter through the reset window instead of `{"boot":1}`. */
  readonly recovery: boolean;
}

export type FlashPhaseView =
  | 'authorizing'
  | 'entering'
  | 'recovery'
  | 'enter'
  | 'identify'
  | 'backup'
  | 'saving'
  | 'write'
  | 'verify'
  | 'final'
  | 'crc'
  | 'exit'
  | 'reconnecting'
  | 'done'
  | 'failed';

export interface FlashView {
  readonly id: number;
  readonly bootloader?: { readonly startAllowed: boolean };
  readonly phase: FlashPhaseView;
  readonly done: number;
  readonly of: number;
  readonly note: string | null;
  readonly source: FlashSourceRequest['kind'];
  readonly target: { readonly fb: number | null; readonly label: string; readonly sha256: string };
  readonly boardId: string | null;
  /**
   * The board as the session last read it before the update (id, hardware version, firmware build and version). The
   * session closes for the bootloader, so the page shows this while the update runs, not "not connected".
   */
  readonly board: { readonly id: string | null; readonly hv: number | null; readonly fb: number | null; readonly fv: number | null } | null;
  /** Follows the recovery wait handle and the start of the first-write commit. */
  readonly canCancel?: boolean;
  readonly writePage?: { readonly done: number; readonly of: number };
  readonly cancelling?: boolean;
  readonly cancelled?: boolean;
  /** True during the passive restart wait. An early cancellation keeps the mark without needing recovery. */
  readonly restarting?: boolean;
  /** Seconds left in the recovery countdown. */
  readonly countdown: number | null;
  /** Set once any page was written: the board may hold no complete application until the run completes. */
  readonly wrote: boolean;
  readonly message: string | null;
  /** True after a failure that left no application: recovery is offered. */
  readonly recoveryOffered: boolean;
  /** After the reconnect: what the board reports against what was flashed. */
  readonly versionCheck: { readonly expected: number | null; readonly reported: number | null; readonly ok: boolean } | null;
  /** The connection (session epoch) that check was read on. This view outlives it; a later connection is not the update's. */
  readonly checkedEpoch?: number;
  readonly result: { readonly written: number; readonly unchanged: number; readonly resyncs: number; readonly crc: number } | null;
  /** The board carries the failed-update mark (possibly in its bootloader): only a live banner from it clears it. */
  readonly marked?: boolean;
  /** Connect on a marked board: listening for the banner (press Reset now), or the wait ran out (Try again). */
  readonly bannerWait?: BannerWaitView | null;
  /** Another board proved by its banner that it is not the marked one: the mark (kept) is this board id's. */
  readonly elsewhere?: string;
}

export type PostFlashPhase = 'awaitingRead' | 'restoreRequired' | 'switchCheck' | 'clear';

export interface PostFlashView {
  readonly boardId: string;
  readonly phase: PostFlashPhase;
  /** Settings that differ from the backup taken before the update. */
  readonly differences: readonly { readonly key: string; readonly backup: number; readonly board: SettingValue | null }[];
  /** The update changed switch or homing settings (W45). */
  readonly switchesChanged: boolean;
  /** Inputs the switch check needs (1..8) and the states this worker read for each. */
  readonly inputs: readonly { readonly disableKey?: string; readonly input: number; readonly label: string; readonly seenOpen: boolean; readonly seenClosed: boolean }[];
  readonly restoreNeeded?: boolean;
  readonly verified?: boolean;
  readonly baselineKeys: number;
  readonly comparison?: { readonly compared: readonly string[]; readonly excluded: readonly string[]; readonly reasons?: Readonly<Record<string, string>> };
  readonly restoreNotes?: readonly string[];
  /** Display only. Never staged for a settings write. */
  readonly offsets?: { readonly read: boolean; readonly changes: readonly {
    readonly offset: string; readonly axis: string; readonly before: number; readonly now: number;
  }[] };
}

export interface FlashServiceDeps {
  readonly marks: BootloaderMarks;
  readonly session: SessionExecutor;
  readonly source: TransportSource;
  readonly clock: SessionClock;
  /** This worker's verified release list (null when none verifies for its origin). */
  readonly releases: () => Promise<FirmwareReleases | null>;
  /** The flash phase switch is on in this worker's release. */
  readonly enabled: boolean;
  /** Fixed worker role, applied to initial requests and persisted recovery images alike. */
  readonly authorizeBegin: (begin: FlashBegin) => string | null;
  readonly onChange: () => void;
  readonly postBackups: (message: FlashBackupsMessage) => void;
  /** Hands the next session connect this transport (the host's prepared-port seam). */
  readonly approveTransport: (port: PortSelector, transport: Transport) => Promise<void>;
}

export type FlashReply = { readonly ok: true } | { readonly ok: false; readonly message: string };

export function fail(message: string): FlashReply {
  return { ok: false, message };
}
