import { sessionSettings, type SessionSnapshot } from '@synthetos/machine';
import { categoryOf, settingsSchemaFor, validate, type RestoreChanges } from '@synthetos/schema';
import { fail, type FlashReply, type FlashServiceDeps, type PostFlashPhase, type PostFlashView } from './flashTypes.ts';
import { offsetChanges } from './offsetChanges.ts';
import { mappedRestore } from './mappedRestore.ts';
import { axes, modeKeys, openNow, refresh, verifiedExceptions } from './switchDisable.ts';
import { PostFlashProgress } from './postFlashProgress.ts';
import { observeInputs, requiredInputs, type SeenInputs } from './switchInputs.ts';

type LockDeps = Pick<FlashServiceDeps, 'session' | 'onChange' | 'source'> & Partial<Pick<FlashServiceDeps, 'clock'>>;

/** Board-specific restore and switch evidence. A new flash always installs its own baseline. */
export class PostFlashLock {
  readonly #d: LockDeps;
  #post: (PostFlashView & { readonly baseline: Readonly<Record<string, number | string>> }) | null = null;
  #busy = false;
  #epoch = -1;
  #lastInput: number | undefined;
  #sourceFb: number | null = null;
  #progress: PostFlashProgress | null = null;

  constructor(deps: LockDeps) {
    this.#d = deps;
  }

  /** The post-flash lock for the connected board, if any. */
  get view(): PostFlashView | null {
    if (this.#post === null) return null;
    const { baseline: _b, ...view } = this.#post;
    return view;
  }
  /**
   * The lock decision for a request while a post-flash lock is active on the connected board: null when it may go
   * on, else why not. Stops are never locked (the host never routes them here).
   */
  lockReason(kind: 'motion' | 'job' | 'setting', setting?: { readonly key: string; readonly value: number }): string | null {
    const p = this.#post;
    const id = this.#d.session.snapshot.identity?.id ?? null;
    if (p === null || p.phase === 'clear' || p.boardId !== id) return null;
    if (kind === 'setting' && p.phase === 'restoreRequired' && setting !== undefined) {
      const want = p.differences.find((d) => d.key === setting.key);
      if (want !== undefined && want.backup === setting.value) return null;
      return `Only the restore of your settings is written now (${setting.key} is not one of them, or not its backed-up value).`;
    }
    if (p.phase === 'switchCheck') return 'Check your limit switches. The update changed the switch settings.';
    if (p.phase === 'restoreRequired') return 'Restore your settings first: the update changed them.';
    return 'Run is reading the settings after the update.';
  }

  /** The page remembers a lock for this board (a reload after a flash): re-arm it. */
  restoreLock(boardId: string, baseline: Readonly<Record<string, number | string>>): void {
    if (this.#post !== null && this.#post.boardId === boardId && this.#post.phase !== 'clear') return;
    this.arm(boardId, baseline);
    this.#d.onChange();
  }

  arm(boardId: string, baseline: Readonly<Record<string, number | string>>, sourceFb?: number | null): void {
    this.#sourceFb = sourceFb ?? null;
    this.#progress = new PostFlashProgress(boardId, this.#d.source.kind === 'fake');
    this.#post = { boardId, phase: 'awaitingRead', differences: [], switchesChanged: false, inputs: [], baselineKeys: Object.keys(baseline).length, baseline };
  }

  dismiss(): void {
    if (this.#post?.phase === 'clear') this.#post = null;
  }

  #verified(installed?: string, sha?: string): boolean {
    return installed !== undefined && (installed === sha || (sha === undefined && this.#d.source.kind === 'fake'));
  }

  /** The page read the settings after the update: compare them with the backup. */
  async compare(installed?: string): Promise<FlashReply> {
    const p = this.#post;
    const s = this.#d.session.snapshot;
    if (p === null || !this.#progress || p.phase === 'clear' || p.phase === 'switchCheck') return fail('No update to check.');
    if (s.identity?.id !== p.boardId) return fail('This is not the board that was updated.');
    const dialect = s.classification?.dialectId;
    if (!dialect) return fail('The board was not identified after the update, so its settings cannot be compared.');
    let sourceFb: number | null;
    try { sourceFb = await this.#progress.source(p.baseline, this.#sourceFb); }
    catch { return fail('Safety storage failed.'); }
    if (this.#post !== p || this.#d.session.snapshot.epoch !== s.epoch) return fail('No update to check.');
    const board = sessionSettings(dialect, s.values);
    const { diff, kept } = mappedRestore(dialect, p.baseline, board, { fb: s.identity.fb, sourceFb });
    const mismatches = diff.changes.map((c) => ({ key: c.key, backup: c.value, board: board[c.key] ?? null }));
    const changed = mismatches.some((d) => categoryOf(d.key) === 'switch' || categoryOf(d.key) === 'homing');
    const fb = s.identity.fb ?? null;
    const offsets = offsetChanges(p.baseline, board);
    const restoreNotes = comparisonNotes(diff, p.baselineKeys, kept, offsets.read);
    restoreNotes.push(...rejectedValues(dialect, diff));
    const skipped = new Set(diff.skipped.map(skip => skip.key));
    const comparison = { compared: Object.keys(p.baseline).filter(key => !skipped.has(key)).sort(), excluded: [...skipped], reasons: Object.fromEntries(diff.skipped.map(item => [item.key, item.reason])) };
    let next = p;
    // Commit the obligation before exposing a restore write, even if the page exits immediately.
    try {
      await this.#progress.update((saved, sha) => {
        const previous = priorVerification(saved, fb);
        const verified = this.#verified(installed, sha) || !!previous;
        const exceptions = verifiedExceptions(previous?.exceptions, s, p.baseline);
        const differences = mismatches.filter(d => !(exceptions[d.key] && d.board === 0));
        const switchesChanged = changed || saved?.switchesChanged === true || p.switchesChanged;
        const restoreNeeded = differences.length > 0 || saved?.restoreNeeded === true;
        const phase: PostFlashPhase = differences.length ? 'restoreRequired' : switchesChanged ? 'switchCheck' : 'clear';
        // H82 requires each open and closed observation from this worker.
        const inputs = phase === 'switchCheck' ? requiredInputs(board).map(input => {
          const key = modeKeys[input.input - 1];
          return key && verified && dialect === 'tinyg-en' && p.baseline[key] === 1 && board[key] === 1
            ? { ...input, disableKey: key } : input;
        }) : [];
        next = { ...p, phase, differences, switchesChanged, inputs, restoreNeeded, verified, restoreNotes, comparison, offsets };
        return phase === 'clear' ? null : { fb, verified, restoreNeeded, switchesChanged, exceptions };
      });
    } catch { return fail('Safety storage failed.'); }
    if (this.#post !== p) return fail('No update to check.');
    this.#epoch = s.epoch;
    this.#lastInput = lastInputAt(s);
    this.#post = next;
    this.#d.onChange();
    return { ok: true };
  }

  #canDisable(key: string): boolean {
    const p = this.#post;
    return !this.#busy && p?.phase === 'switchCheck' && p.verified === true && p.baseline[key] === 1 &&
      p.inputs.some(i => i.disableKey === key);
  }

  /** C5 still goes through hostAccess and the ordinary gated write. Persist
   * intent before issuing it. No in-flight read can complete H82. */
  async disable(key: string, dispatch: () => boolean): Promise<boolean> {
    const { session, clock } = this.#d;
    const p = this.#post;
    const progress = this.#progress;
    const epoch = this.#epoch;
    if (!clock || !progress || !p || !this.#canDisable(key)) return false;
    const same = () => this.#post === p && session.snapshot.identity?.id === p.boardId && session.snapshot.epoch === epoch;
    if (!same()) return false;
    this.#busy = true;
    let sent = false;
    try {
      if (!await refresh({ session, clock }, [key, 'in']) || !same() || !openNow(session.snapshot, key, clock.now())) return false;
      await progress.update(saved => {
        if (!saved?.verified || !saved.switchesChanged || saved.fb !== session.snapshot.identity?.fb) throw Error('Restore changed');
        return { ...saved, exceptions: { ...saved.exceptions, [key]: 'pending' } };
      });
      if (!same() || !openNow(session.snapshot, key, clock.now())) return false;
      sent = dispatch();
      if (sent) void this.#recheckAfterWrite(epoch, key);
      return sent;
    } catch { return false; }
    finally { if (!sent) this.#busy = false; }
  }

  async #recheckAfterWrite(epoch: number, key: string): Promise<void> {
    const { session, clock } = this.#d;
    const p = this.#post;
    if (!clock || !p) return;
    const id = session.snapshot.settingWrite?.id;
    try {
      await new Promise<void>(done => {
        const unwatch = session.subscribe(s => {
          if (s.epoch === epoch && s.base !== 'NOT_CONNECTED' && s.settingWrite?.id === id && s.settingWrite?.phase !== 'done') return;
          unwatch();
          done();
        });
      });
      if (this.#post !== p) return;
      // Until the mode reads finish no page-initiated compare may reuse the old groups.
      const s = session.snapshot;
      const fresh = s.epoch === epoch && s.settingWrite?.key === key &&
        s.settingWrite.outcome === 'verified' && await refresh({ session, clock }, axes);
      if (this.#post !== p) return;
      this.#post = { ...p, phase: 'awaitingRead', inputs: [] };
      if (fresh && epoch === session.snapshot.epoch) await this.compare();
    } finally {
      this.#busy = false;
      this.#d.onChange();
    }
  }

  /** The user says every switch was pressed: allowed only when this worker saw each one open and closed. */
  async switchCheckDone(): Promise<FlashReply> {
    const p = this.#post;
    const s = this.#d.session.snapshot;
    if (this.#busy || this.#epoch !== s.epoch || !this.#progress || p?.phase !== 'switchCheck' ||
      p.boardId !== s.identity?.id || s.base === 'ALARM' || s.overlays.some(o => ['FAULT', 'LOST', 'STALE'].includes(o))) return fail('There is no switch check to finish.');
    const missing = p.inputs.filter((i) => !(i.seenOpen && i.seenClosed));
    if (missing.length > 0) return fail(`Not seen changing yet: ${missing.map((m) => m.label).join(', ')}. Press and release each one.`);
    try { await this.#progress.update(() => null); } catch { return fail('Safety storage failed.'); }
    if (this.#post !== p) return fail('There is no switch check to finish.');
    this.#post = { ...p, phase: 'clear' };
    this.#d.onChange();
    return { ok: true };
  }

  observe(s: SessionSnapshot): void {
    const p = this.#post;
    if (p?.phase !== 'switchCheck' || s.identity?.id !== p.boardId) return;
    if (this.#epoch !== s.epoch) {
      this.#post = { ...p, phase: 'awaitingRead', inputs: [] };
      this.#d.onChange();
      return;
    }
    const input = s.values['in'];
    if (this.#busy || !input || input.status !== 0 || input.at <= (this.#lastInput ?? -1)) return;
    this.#lastInput = input.at;
    const seen: SeenInputs = new Map(p.inputs.map(i => [i.input, { open: i.seenOpen, closed: i.seenClosed }]));
    if (!observeInputs(p.inputs, { in: input }, seen)) return;
    const inputs = p.inputs.map(i => ({ ...i, seenOpen: seen.get(i.input)?.open === true, seenClosed: seen.get(i.input)?.closed === true }));
    this.#post = { ...p, inputs };
    this.#d.onChange();
  }
}

function comparisonNotes(diff: RestoreChanges, total: number, kept: readonly string[], offsetsRead: boolean): string[] {
  const restoreNotes = [...new Set(diff.skipped.filter(skip => skip.reason.startsWith('Not on 450.05:')).map(skip => skip.reason))];
  if (kept.length) restoreNotes.push(`The board keeps its current values for ${kept.join(', ')}.`);
  else if (!diff.changes.length && diff.same > 0) restoreNotes.push(`${diff.same} of ${total} settings compared. No differences found.`);
  if (!offsetsRead) restoreNotes.push('Work offsets were not compared.');
  return restoreNotes;
}

// A different value cannot discharge H81. Never direct the member to apply
// a replacement that the worker must refuse.
function rejectedValues(dialect: string, diff: RestoreChanges): string[] {
  if (dialect !== 'tinyg-en' || !diff.changes.length) return [];
  const schema = settingsSchemaFor('tinyg-en');
  const values = Object.fromEntries(diff.changes.map(({ key, value }) => [key, value]));
  const invalid = validate(values, schema).filter(i => ['range', 'belowMinimum', 'enum', 'hwAllowed', 'notInteger'].includes(i.code));
  return invalid.map(i => `Run can’t restore ${i.key}. This firmware doesn’t accept the backed-up value.`);
}

function lastInputAt(s: SessionSnapshot): number | undefined {
  return s.values['in']?.at;
}

function priorVerification(saved: import('./postFlashProgress.ts').Progress | undefined, fb: number | null) {
  return fb !== null && saved?.fb === fb && saved.verified ? saved : undefined;
}
