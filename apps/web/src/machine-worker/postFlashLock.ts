import { sessionSettings, type SessionSnapshot } from '@synthetos/machine';
import { categoryOf, restoreChanges } from '@synthetos/schema';
import { fail, type FlashReply, type FlashServiceDeps, type PostFlashPhase, type PostFlashView } from './flashTypes.ts';
import { observeInputs, requiredInputs, type SeenInputs } from './switchInputs.ts';

/** Board-specific restore and switch evidence. A new flash always installs its own baseline. */
export class PostFlashLock {
  readonly #d: Pick<FlashServiceDeps, 'session' | 'onChange'>;
  #post: (PostFlashView & { readonly baseline: Readonly<Record<string, number | string>> }) | null = null;
  #seen: SeenInputs = new Map();

  constructor(deps: Pick<FlashServiceDeps, 'session' | 'onChange'>) {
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
    if (this.#post !== null && this.#post.boardId === boardId) return;
    this.arm(boardId, baseline);
    this.#d.onChange();
  }

  arm(boardId: string, baseline: Readonly<Record<string, number | string>>): void {
    this.#post = { boardId, phase: 'awaitingRead', differences: [], switchesChanged: false, inputs: [], baselineKeys: Object.keys(baseline).length, baseline };
  }

  dismiss(): void {
    if (this.#post?.phase === 'clear') this.#post = null;
  }

  /** The page read the settings after the update: compare them with the backup. */
  compare(): FlashReply {
    const p = this.#post;
    const s = this.#d.session.snapshot;
    if (p === null) return fail('No update to check.');
    if (s.identity?.id !== p.boardId) return fail('This is not the board that was updated.');
    const dialect = s.classification?.dialectId ?? null;
    if (dialect === null) return fail('The board was not identified after the update, so its settings cannot be compared.');
    const board = sessionSettings(dialect, s.values);
    const diff = restoreChanges(dialect, p.baseline, board, s.identity?.fb);
    const differences = diff.changes.map((c) => ({ key: c.key, backup: c.value, board: board[c.key] ?? null }));
    const switchesChanged = p.switchesChanged || differences.some((d) => categoryOf(d.key) === 'switch' || categoryOf(d.key) === 'homing');
    let phase: PostFlashPhase;
    if (differences.length > 0) phase = 'restoreRequired';
    else if (switchesChanged) phase = 'switchCheck';
    else phase = 'clear';
    const inputs = phase === 'switchCheck' ? requiredInputs(board) : [];
    if (phase === 'switchCheck' && p.phase !== 'switchCheck') this.#seen.clear();
    this.#post = { ...p, phase, differences, switchesChanged, inputs, restoreNotes: [...new Set(diff.skipped.filter(skip => skip.reason.startsWith('Not on 450.05:')).map(skip => skip.reason))] };
    this.#refreshInputs();
    this.#d.onChange();
    return { ok: true };
  }

  /** The user says every switch was pressed: allowed only when this worker saw each one open and closed. */
  switchCheckDone(): FlashReply {
    const p = this.#post;
    if (p === null || p.phase !== 'switchCheck') return fail('There is no switch check to finish.');
    const missing = p.inputs.filter((i) => !(i.seenOpen && i.seenClosed));
    if (missing.length > 0) return fail(`Not seen changing yet: ${missing.map((m) => m.label).join(', ')}. Press and release each one.`);
    this.#post = { ...p, phase: 'clear' };
    this.#d.onChange();
    return { ok: true };
  }

  #refreshInputs(): void {
    const p = this.#post;
    if (p === null || p.phase !== 'switchCheck') return;
    const inputs = p.inputs.map((i) => {
      const seen = this.#seen.get(i.input);
      return { ...i, seenOpen: seen?.open === true, seenClosed: seen?.closed === true };
    });
    this.#post = { ...p, inputs };
  }

  observe(s: SessionSnapshot): void {
    const p = this.#post;
    if (p === null || p.phase !== 'switchCheck' || s.identity?.id !== p.boardId) return;
    if (observeInputs(p.inputs, s.values, this.#seen)) {
      this.#refreshInputs();
      this.#d.onChange();
    }
  }
}
