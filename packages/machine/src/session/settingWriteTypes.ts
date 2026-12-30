import type { JsonValue } from '@synthetos/protocol';

/** How a settings write ended. */
export type SettingWriteOutcome =
  /** Written, and the read-back matches at the table's precision. */
  | 'verified'
  /** Written (status 0), but the read-back differs or could not be read. */
  | 'mismatch'
  /** The board answered the write with a non-zero status: nothing was stored. */
  | 'rejected'
  /** Not written: the idle gate failed (or could not be read). */
  | 'refused'
  /** The write was sent but its answer never came or arrived damaged: the board may or may not hold the value. */
  | 'unconfirmed'
  /** The link dropped, the board reset or a FAULT latched while the write was in progress. */
  | 'interrupted';

/**
 * One settings write in progress or just finished (SAFETY §4.6, amendment 2026-11-02). At most one exists:
 * a new write is refused until this one is `done`.
 */
export interface SettingWriteState {
  readonly switchGate?: { readonly modeAt?: number };
  /** Increases by one per accepted write on this session (the window matches results by it). */
  readonly id: number;
  readonly key: string;
  readonly value: number;
  readonly phase: 'gate' | 'writing' | 'readback' | 'done';
  /** Polled gate values, as read right before the write. */
  readonly gate: Readonly<Partial<Record<'stat' | 'hold' | 'vel' | 'qr' | 'unit' | 'spe' | 'spc', number>>>;
  /** The board's answer to the write: footer status and the value it echoed. */
  readonly answer?: { readonly status: number; readonly value: JsonValue | null };
  /** An exception report (`er`) the board sent while this write was being answered: its status (106 on EN, 9 on TG). */
  readonly exception?: number;
  /** The value read back after the write. */
  readonly readBack?: JsonValue | null;
  readonly outcome?: SettingWriteOutcome;
  /** Plain words: why it was refused, or what went wrong. */
  readonly detail?: string;
}
