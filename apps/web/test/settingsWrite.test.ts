import { authorizeMissingSwitch } from '../src/live/missingSwitch.ts';
import { reversePlan } from "../src/live/settingsRevert.ts";
/**
 * Settings writes in the window (SAFETY §4.6, H57-H63, T-S95..T-S99,
 * amendment 2026-11-02): the apply sequencer (backup first, one write at a
 * time with its result awaited, communication settings last, stop at the
 * first failure, revert from the backup), the gate that enables the settings
 * controls (phase switch on, approved, idle), and the controls themselves.
 */
import { describe, expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { planSettingsWrite, changeRisk, type PlannedChange } from '@synthetos/schema';
import { SettingsApplier, type ApplyDeps, type ApplyState } from '../src/live/settingsApply.ts';
import type { BackupFile } from '../src/live/backup.ts';
import { createWorkspaceModel, INITIAL_LIVE_VIEW, type LiveView } from '../src/workspace/model.ts';
import { clearDraft, setDraft } from '../src/workspace/boardFacts.ts';
import { pendingPlan, settingsWriteBlocked, writableKey } from '../src/workspace/settings/pending.ts';
import { editBlocked } from '../src/workspace/settings/editGate.ts';
import { ReviewPanel } from '../src/workspace/settings/ReviewPanel.tsx';
import { confirming, reviewOpen } from '../src/workspace/settings/reviewState.ts';
import { AllSettings, settingsGroup } from '../src/workspace/settings/AllSettings.tsx';
import { ApplyConfirm } from '../src/workspace/settings/SettingsUi.tsx';

type Snapshot = NonNullable<LiveView['message']>['snapshot'];
type SettingWrite = NonNullable<Snapshot['settingWrite']>;

function snap(extra: Partial<Snapshot> = {}): Snapshot {
  return {
    base: 'CONNECTED_UNKNOWN',
    overlays: [],
    primaryOverlay: null,
    epoch: 1,
    port: null,
    probe: null,
    identity: { fb: 450.01, fv: 0.97, hp: 1, hv: 8, id: 'SIM-EN-0001' },
    classification: { dialectId: 'tinyg-en', mode: 'full', reason: 'en-approved', detail: '', upgradeOffer: false },
    footerRev: 3,
    live: { machineClass: 'idle', stat: 1, vel: 0, hold: 0, pos: {}, mpo: {} },
    values: {},
    fault: null,
    ackVerifying: false,
    blocked: null,
    notices: { adviseEstop: false },
    xoff: false,
    lastAckAt: null,
    stale: null,
    sent: { lines: 0, realtime: 0 },
    settingWrite: null,
    ...extra,
  } as unknown as Snapshot;
}

const BOARD = { xvm: 16000, xfr: 2000, xtn: 0, xtm: 300, st: 0, xsn: 3, xsx: 2, ysn: 3, ysx: 2, zsn: 0, zsx: 3, asn: 0, asx: 0, '1po': 0, ee: 0, jv: 4 };

function view(s: Snapshot | null, settingsWrites = true, settings: Record<string, number> = BOARD): LiveView {
  if (s === null) return INITIAL_LIVE_VIEW;
  return {
    ...INITIAL_LIVE_VIEW,
    message: { v: 3, kind: 'snapshot', snapshot: s, dro: { axes: [], machineSource: { label: 'status report', at: null, ageMs: null, lag: 'none' }, workSource: { label: 'status report' }, units: 'mm', wcs: { code: null, offsets: null, total: null }, marker: null }, lag: { amberMs: 1000, redMs: 2000 }, motion: false, settingsWrites } as LiveView['message'],
    readout: { dialectId: 'tinyg-en', phase: { kind: 'recorded', hash: 'h' }, settings },
  };
}

function change(key: string, from: number, to: number, label = key): PlannedChange {
  return { key, label, from, to, words: `${from} → ${to}`, risk: changeRisk('tinyg-en', key, from, to) };
}

const BACKUP: BackupFile = {
  format: 'synthetos-run-settings-backup',
  version: 1,
  takenAt: '2026-11-02T12:00:00.000Z',
  reason: 'manual',
  board: { id: 'SIM-EN-0001', dialect: 'tinyg-en', fb: 450.01, fv: 0.97, hp: 1, hv: 8, fbs: null },
  units: { unit: 1, label: 'mm', g21Sent: false, note: '' },
  method: '',
  groups: {},
  tokens: { ...BOARD },
  unanswered: [],
};

/** A fake worker: each write gets an id; the test decides each result by pushing a snapshot. */
class Rig {
  readonly calls: string[] = [];
  readonly states: ApplyState[] = [];
  id = 0;
  backups = 0;
  failBackup = false;
  pending: { id: number; key: string; value: number }[] = [];
  readonly timers = new Map<number, () => void>();
  #t = 0;
  applier: SettingsApplier;
  epoch = 1;

  current = { ...BOARD };
  readonly boardId: string | null;
  constructor(boardId = BACKUP.board.id) {
    this.boardId = boardId;
    const deps: ApplyDeps = {
      writeSetting: async (key, value) => {
        this.calls.push(`write ${key}=${value}`);
        this.id += 1;
        this.pending.push({ id: this.id, key, value });
        return { ok: true, id: this.id };
      },
      backup: async () => {
        this.calls.push('backup');
        this.backups += 1;
        if (this.failBackup) throw new Error('the board did not answer');
        return { ...BACKUP, board: { ...BACKUP.board, id: this.boardId }, tokens: { ...this.current } };
      },
      saveBackup: async (file) => {
        this.calls.push('save');
        return `saved-${file.takenAt}`;
      },
      setTimeout: (fn) => {
        const id = ++this.#t;
        this.timers.set(id, fn);
        return id;
      },
      clearTimeout: (handle) => {
        this.timers.delete(handle as number);
      },
      onChange: (s) => this.states.push(s),
    };
    this.applier = new SettingsApplier(deps);
    this.applier.onSnapshot(snap({ identity: this.identity() }));
  }

  identity(): Snapshot['identity'] { return { ...snap().identity!, id: this.boardId ?? '' }; }

  /** Finishes the oldest pending write with `outcome`. */
  finish(outcome: SettingWrite['outcome'], detail = ''): void {
    const p = this.pending.shift();
    if (p === undefined) throw new Error('no pending write');
    if (outcome === 'verified') Object.assign(this.current, { [p.key]: p.value });
    this.applier.onSnapshot(snap({ identity: this.identity(), epoch: this.epoch, values: { x: { status: 0, at: p.id, value: { vm: this.current.xvm, fr: this.current.xfr } } }, settingWrite: { id: p.id, key: p.key, value: p.value, phase: 'done', gate: {}, outcome, detail } as SettingWrite }));
  }
}

const tick = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('the apply sequencer', () => {
  it.each([false, true])('no id permits revert only on the same link (reconnect %s)', async reconnect => {
    const rig = new Rig(null);
    const run = rig.applier.apply([change('xvm', 16000, 15000)]);
    await tick();
    expect(rig.calls.at(-1)).toBe('write xvm=15000');
    rig.finish('verified');
    const result = await run;
    if (result.kind !== 'done' || !result.revert) throw new Error('missing revert');
    expect(result.revert.guard.boardId).toBe('no-id@1');
    if (reconnect) rig.applier.onSnapshot(snap({ identity: rig.identity(), epoch: 2 }));
    const reverse = rig.applier.revert(result.revert);
    await tick();
    if (reconnect) expect(rig.calls).toEqual(['backup', 'save', 'write xvm=15000']);
    else {
      expect(rig.calls.at(-1)).toBe('write xvm=16000');
      rig.finish('verified');
    }
    await reverse;
  });

  it('backs up first, then writes one setting at a time, each only after the previous result', async () => {
    const rig = new Rig();
    const run = rig.applier.apply([change('xvm', 16000, 15000), change('xfr', 2000, 1800)]);
    await tick();
    expect(rig.calls).toEqual(['backup', 'save', 'write xvm=15000']);
    await tick();
    expect(rig.calls).toHaveLength(3); // the second write waits for the first result
    rig.finish('verified');
    await tick();
    expect(rig.calls.at(-1)).toBe('write xfr=1800');
    rig.finish('verified');
    const end = await run;
    expect(end).toMatchObject({ kind: 'done', mode: 'apply', backupName: 'saved-2026-11-02T12:00:00.000Z' });
    if (end.kind !== 'done') throw new Error();
    expect(end.steps.map((s) => s.status)).toEqual(['verified', 'verified']);
  });

  it('keeps status 117 scoped to the refused setting after a verified write', async () => {
    const rig = new Rig();
    const run = rig.applier.apply([change('xvm', 16000, 15000), change('xfr', 2000, 1800), change('xtm', 300, 280)]);
    await tick();
    rig.finish('verified');
    await tick();
    rig.finish('rejected', 'The board refused the write: a job is running or has moves queued (status 117). Nothing changed; set it when the machine is idle.');
    const end = await run;
    if (end.kind !== 'failed') throw new Error();
    expect(end.steps.map((s) => s.status)).toEqual(['verified', 'failed', 'notRun']);
    for (const text of [end.message, end.steps[1]?.detail]) {
      expect(text).toContain('status 117');
      expect(text).toContain('when the machine is idle');
      expect(text).not.toContain('Nothing changed');
    }
    expect(end.message).toContain('Written and read back');
    expect(end.message).toContain('1/3');
  });

  it('writes nothing when the backup cannot be completed', async () => {
    const rig = new Rig();
    rig.failBackup = true;
    const end = await rig.applier.apply([change('xvm', 16000, 15000)]);
    expect(end).toMatchObject({ kind: 'failed', revertable: false });
    if (end.kind === 'failed') expect(end.message).toMatch(/Nothing was written: the backup could not be completed/);
    expect(rig.calls.filter((c) => c.startsWith('write'))).toEqual([]);
  });

  it('puts communication settings last and jv very last', async () => {
    const rig = new Rig();
    const run = rig.applier.apply([change('jv', 4, 3), change('ee', 0, 1), change('xvm', 16000, 15000)]);
    for (let i = 0; i < 3; i++) {
      await tick();
      rig.finish('verified');
    }
    await run;
    expect(rig.calls.filter((c) => c.startsWith('write'))).toEqual(['write xvm=15000', 'write ee=1', 'write jv=3']);
  });
});

describe('Apply sequencer: failure and interruption', () => {
  it.each([
    ['another board', { identity: { ...snap().identity, id: 'OTHER' } }],
    ['new connection', { epoch: 2 }],
    ['loss', { overlays: ['LOST'] }],
    ['disconnect', { base: 'NOT_CONNECTED' }],
    ['new build', { identity: { ...snap().identity, fb: 450.02 } }],
    ['changed feed', { values: { x: { status: 0, at: 3, value: { fr: 950 } }, xfr: { status: 0, at: 1, value: 1800 } } }],
  ] as const)('retires the result on %s even if the old values later return', async (_, patch) => {
    const rig = new Rig();
    const run = rig.applier.apply([change('xfr', 2000, 1800)]);
    await tick();
    rig.finish('verified');
    const end = await run;
    if (end.kind !== 'done' || !end.revert) throw new Error('missing reverse plan');
    rig.applier.onSnapshot(snap({ values: { x: { status: 0, at: 2, value: { fr: 1800 } } },
      settingWrite: { id: 1 } as SettingWrite, ...patch as Partial<Snapshot> }));
    rig.applier.onSnapshot(snap({ values: { x: { status: 0, at: 4, value: { fr: 1800 } } } }));
    if ('epoch' in patch) expect(rig.applier.state).toEqual({ kind: 'idle' });
    else expect(rig.applier.state).toMatchObject({ revert: null, revertReason: expect.any(String) });
    await rig.applier.revert(end.revert);
    expect(rig.calls.filter(c => c.startsWith('write'))).toHaveLength(1);
  });

  it('cannot replay a previously reviewed plan after another apply begins', async () => {
    const rig = new Rig();
    const run = rig.applier.apply([change('xfr', 2000, 1800)]);
    await tick();
    rig.finish('verified');
    const end = await run;
    if (end.kind !== 'done' || !end.revert) throw new Error('missing reverse plan');
    const next = rig.applier.apply([change('xvm', 16000, 15000)]);
    await tick();
    rig.finish('verified');
    await next;
    await rig.applier.revert(end.revert);
    expect(rig.backups).toBe(2);
    expect(rig.calls.filter(c => c.startsWith('write'))).toHaveLength(2);
  });

  it('checks the fresh backup and all keys before the first reverse write', async () => {
    const rig = new Rig();
    const run = rig.applier.apply([change('xvm', 16000, 15000), change('xfr', 2000, 1800)]);
    await tick();
    rig.finish('verified');
    await tick();
    rig.finish('verified');
    const end = await run;
    if (end.kind !== 'done' || !end.revert) throw new Error('missing reverse plan');
    rig.current.xfr = 950;
    expect(await rig.applier.revert(end.revert)).toMatchObject({ kind: 'failed' });
    expect(rig.calls.filter(c => c.startsWith('write'))).toHaveLength(2);
  });

});

describe('Apply results', () => {
  it('stops on a read-back mismatch and withholds automatic revert until values are known', async () => {
    const rig = new Rig();
    const run = rig.applier.apply([change('xvm', 16000, 15000), change('xfr', 2000, 1800), change('xtm', 300, 280)]);
    await tick();
    rig.finish('verified');
    await tick();
    rig.finish('mismatch', 'Written, but the board reads back 1700, not 1800.');
    const end = await run;
    expect(end).toMatchObject({ kind: 'failed', mode: 'apply', revertable: false });
    if (end.kind !== 'failed') throw new Error();
    expect(end.steps.map((s) => s.status)).toEqual(['verified', 'failed', 'notRun']);
    expect(end.message).toMatch(/Stopped at the first problem/);
    expect(rig.calls.filter((c) => c.startsWith('write'))).toEqual(['write xvm=15000', 'write xfr=1800']);

    expect(end.revertReason).toBeTruthy();
    expect(end.revert).toBeUndefined();
  });

  it('backs up again and verifies each reverse step before advancing', async () => {
    const rig = new Rig();
    const run = rig.applier.apply([change('xvm', 16000, 15000), change('xfr', 2000, 1800)]);
    await tick();
    rig.finish('verified');
    await tick();
    rig.finish('verified');
    const end = await run;
    if (end.kind !== 'done' || !end.revert) throw new Error('missing reverse plan');
    const back = rig.applier.revert(end.revert);
    await tick();
    rig.finish('verified');
    await tick();
    rig.finish('verified');
    const reverted = await back;
    expect(reverted).toMatchObject({ kind: 'done', mode: 'revert' });
    // Both verified writes are reversed through the same pipeline.
    expect(rig.calls.filter((c) => c.startsWith('write')).slice(2)).toEqual(['write xvm=16000', 'write xfr=2000']);
    expect(rig.backups).toBe(2);
  });

  it('a refused first write changed nothing: no revert is offered', async () => {
    const rig = new Rig();
    const run = rig.applier.apply([change('xvm', 16000, 15000)]);
    await tick();
    rig.finish('refused', 'Not written: the board must be idle.');
    const end = await run;
    expect(end).toMatchObject({ kind: 'failed', revertable: false });
  });

  it('a link change or no result in time stops the run', async () => {
    const rig = new Rig();
    const run = rig.applier.apply([change('xvm', 16000, 15000), change('xfr', 2000, 1800)]);
    await tick();
    rig.applier.onSnapshot(snap({ epoch: 2 }));
    expect(await run).toMatchObject({ kind: 'failed' });

    const slow = new Rig();
    const late = slow.applier.apply([change('xvm', 16000, 15000)]);
    await tick();
    for (const fn of [...slow.timers.values()]) fn();
    const end = await late;
    expect(end).toMatchObject({ kind: 'failed' });
    if (end.kind === 'failed') expect(end.steps[0]?.outcome).toBe('unconfirmed');
  });
});

describe('the settings controls gate (enabled only with the phase switch on and the machine idle)', () => {
  it('directs recoverable reconnects to the position check in Job', () => {
    const s = snap({ primaryOverlay: 'UNKNOWN', overlays: ['UNKNOWN'] });
    expect(settingsWriteBlocked(view(s))).toBe('Open Job and answer the position question.');
    expect(settingsWriteBlocked(view({ ...s, overlays: ['UNKNOWN', 'READ_ONLY'] }))).toContain('disconnect and connect again');
  });

  it('blocks with plain words for every state that is not an approved, idle, read board', () => {
    expect(settingsWriteBlocked(null)).toMatch(/Connect a board/);
    for (const blocked of [settingsWriteBlocked, editBlocked]) expect(blocked(view(snap(), false))).toBe('Changing settings is not turned on for this origin.');
    expect(settingsWriteBlocked(view(snap({ overlays: ['READ_ONLY'], classification: { dialectId: 'tinyg-en', mode: 'readOnly', reason: 'en-not-approved', detail: '', upgradeOffer: false } } as Partial<Snapshot>)))).toMatch(/read-only/);
    expect(settingsWriteBlocked(view(snap({ overlays: ['ORPHANED_MOTION'], live: { ...snap().live, machineClass: 'held' } } as Partial<Snapshot>)))).toMatch(/motion left/);
    expect(settingsWriteBlocked(view(snap({ overlays: ['FAULT'] } as Partial<Snapshot>)))).toMatch(/fault/);
    expect(settingsWriteBlocked(view(snap({ overlays: ['UNKNOWN'] } as Partial<Snapshot>)))).toMatch(/not trusted/);
    expect(settingsWriteBlocked(view(snap({ overlays: ['STALE'] } as Partial<Snapshot>)))).toMatch(/stopped answering/);
    expect(settingsWriteBlocked(view(snap({ live: { machineClass: 'running', stat: 5, vel: 100, pos: {}, mpo: {} } } as Partial<Snapshot>)))).toMatch(/only while the machine is idle/);
    expect(settingsWriteBlocked(view(snap({ live: { machineClass: 'idle', stat: 1, vel: 3, pos: {}, mpo: {} } } as Partial<Snapshot>)))).toMatch(/moving/);
    expect(settingsWriteBlocked(view(snap({ live: { machineClass: 'idle', stat: 1, vel: 0, hold: 4, pos: {}, mpo: {} } } as Partial<Snapshot>)))).toMatch(/holding/);
    expect(settingsWriteBlocked(view(snap(), true, {}))).toMatch(/settings read/);
    expect(settingsWriteBlocked(view(snap()))).toBeNull();
  });

  it('only reviewed, non-forbidden keys can be edited', () => {
    expect(writableKey('xvm', 'tinyg-en')).toBe(true);
    expect(writableKey('st', 'tinyg-en')).toBe(true);
    for (const k of ['hv', 'fb', 'id', 'baud', 'ex', 'ej', 'jv', 'rxm', 'js', 'ee', 'ec', 'si', 'spe', 'rthb']) expect(writableKey(k, 'tinyg-en'), k).toBe(false);
    expect(writableKey('xvm', 'tinyg-449-stock')).toBe(false);
    expect(writableKey('xvm', null)).toBe(false);
  });

  it('the Apply control is disabled unless the switch is on and the machine idle; it lists the diff and high-risk rows', () => {
    clearDraft();
    setDraft('xfr', 1800);
    setDraft('st', 1);
    const render = (v: LiveView): string => {
      const model = createWorkspaceModel();
      model.live.value = v;
      return renderToString(h(ReviewPanel, { model }));
    };
    reviewOpen.value = true;
    const apply = (html: string): string => /<button[^>]*data-action="apply-settings"[^>]*>/.exec(html)?.[0] ?? '';
    const ready = render(view(snap()));
    expect(apply(ready)).not.toMatch(/\sdisabled/);
    expect(apply(ready)).toMatch(/data-machine-control="settings-write"/);
    expect(ready).toMatch(/data-pending-key="xfr"/);
    expect(ready).toMatch(/data-pending-key="st"[^>]*class="high-risk"/);
    expect(ready).toMatch(/always pressed or never pressed/);
    for (const v of [view(snap({ live: { machineClass: 'running', stat: 5, vel: 100, pos: {}, mpo: {} } } as Partial<Snapshot>)), view(snap({ overlays: ['UNKNOWN'] } as Partial<Snapshot>))]) {
      expect(apply(render(v))).toMatch(/\sdisabled/);
    }
    // Switch off or a read-only board: no review panel at all, so no Apply control (review finding 4).
    for (const v of [view(snap(), false), view(snap({ overlays: ['READ_ONLY'] } as Partial<Snapshot>))]) expect(render(v)).toBe('');
    // The plan orders and screens the drafts against the board.
    const plan = pendingPlan(view(snap()));
    expect(plan?.ok && plan.changes.map((c) => c.key)).toEqual(['xfr', 'st']);
    clearDraft();
    reviewOpen.value = false;
    expect(render(view(snap()))).toBe('');
  });

  it('the high-risk confirmation names each consequence and needs a tick each plus the typed word; Cancel comes first', () => {
    const html = renderToString(h(ApplyConfirm, { changes: [change('st', 0, 1, 'Switch type'), change('xfr', 2000, 1800, 'X max feed')], view: view(snap()), onCancel: () => undefined, onConfirm: () => undefined }));
    expect(html).toMatch(/Confirm high-risk changes/);
    expect(html).toMatch(/data-risk-key="st"/);
    expect(html).not.toMatch(/data-risk-key="xfr"/);
    expect(html).toMatch(/Test each switch after applying/);
    expect(html).toMatch(/Type WRITE/);
    expect(/<button[^>]*data-action="confirm-apply"[^>]*>/.exec(html)?.[0]).toMatch(/\sdisabled/);
    expect(html.indexOf('data-action="cancel-apply"')).toBeLessThan(html.indexOf('data-action="confirm-apply"'));
    expect(html).toMatch(/Write 2 settings to this board \(SIM-EN-0001\)/);
  });

  it('All settings is a searchable table, one group at a time, with plain names, units and descriptions', () => {
    settingsGroup.value = 'axis-x';
    const html = renderToString(h(AllSettings, { view: view(snap()) }));
    settingsGroup.value = null;
    expect(html).toMatch(/aria-label="Search settings"/);
    expect(html).toMatch(/class="settings-group-head" data-group="axis-x"/);
    expect(html).toMatch(/data-key="xvm"/);
    expect(html).toMatch(/mm\/min/);
    expect(html).not.toMatch(/<details/);
  });

  // Restoring a backup file now goes through "Add a backup file…" and Restore on its row (Board settings spec §5.8):
  // firmwareHub.test.ts holds the staging, identity-skip, other-dialect and inches checks for that one path.
});

it('an unclassified board cannot accept a switch polarity edit', () => {
  expect(writableKey('st', null)).toBe(false);
  expect(writableKey('st', 'tinyg-449-stock')).toBe(false);
});

it('never shows a retired reverse diff or its confirmation', () => {
  const model = createWorkspaceModel();
  model.live.value = { ...view(snap()), apply: { kind: 'done', mode: 'apply', steps: [], backupName: 'saved', revert: null } };
  const plan = { changes: [change('xfr', 1800, 2000)], guard: { epoch: 1, boardId: 'id', fb: 450, fbs: null, writeId: 1, expected: { xfr: 1800 } } };
  try {
    for (const stage of ['review', 'confirm'] as const) {
      confirming.value = { stage, plan };
      const html = renderToString(h(ReviewPanel, { model }));
      expect(html).toContain('data-apply="done"');
      expect(confirming.value).toEqual({ stage, plan });
      expect(html).not.toMatch(/data-pending-key|confirm-apply/);
    }
  } finally { confirming.value = false; }
});

it('does not offer a reverse whose complete receipt exceeds the worker limit', () => {
  const axes = [...'xyza'];
  const axis = { vm: 800, fr: 800, tm: 200, tn: 0, jm: 500, jh: 500, sv: 200, lv: 100, lb: 3, zb: 3 };
  const values = Object.fromEntries(axes.map(k => [k, { value: axis, status: 0, at: 1 }]));
  const board = snap({ values, settingWrite: { id: 1 } as SettingWrite });
  const steps = axes.flatMap(k => Object.entries(axis).map(([suffix, to]) => ({ key: k + suffix, to, status: 'verified' })));
  const tokens = Object.fromEntries(steps.map(({ key, to }) => [key, to + 1]));
  const plan = (n: number) => reversePlan(board, 1, { ...BACKUP, tokens }, steps.slice(0, n));
  expect(plan(32).revert?.changes).toHaveLength(32);
  expect(plan(33).revert).toBeUndefined();
});

it('permits a completed EN stat 3 with no hold or velocity, never a program pause or uncertain TG', () => {
  const live = { ...snap().live, machineClass: 'programStop' as const, stat: 3, vel: 0, hold: 0, qr: 32 };
  expect(settingsWriteBlocked(view(snap({ live })))).toBeNull();
  for (const s of [snap({ live: { ...live, qr: 30 } }), snap({ live: { ...live, hold: 6 } }), snap({ live: { ...live, vel: 1 } }), snap({ live, classification: { ...snap().classification!, dialectId: 'tinyg-440' } })]) {
    const message = settingsWriteBlocked(view(s));
    expect(message).toContain('idle');
    expect(message).not.toContain('programStop');
  }
});

it.each([[1, 'idle'], [3, 'programStop'], [4, 'end']] as const)('refuses a checked, unstarted file at rest in stat %i', (stat, machineClass) => {
  const job = { phase: 'ready' } as NonNullable<Snapshot['job']>;
  const live = { ...snap().live, machineClass, stat, vel: 0, hold: 0, qr: 32 };
  expect(settingsWriteBlocked(view(snap({ live, job, base: 'IDLE_UNHOMED' })))).toBe('Settings are written only while idle with no job loaded or armed.');
});

it.each([false, true])('settings reopen at rest after a manual move at EN stat 3, finished job loaded = %s', finished => {
  const job = finished ? { phase: 'done' } as NonNullable<Snapshot['job']> : null;
  const live = { ...snap().live, machineClass: 'programStop' as const, stat: 3, vel: 0, hold: 0, qr: 32 };
  expect(settingsWriteBlocked(view(snap({ live, job, base: 'JOGGING' })))).toContain('idle');
  expect(settingsWriteBlocked(view(snap({ live, job, base: 'IDLE_UNHOMED' })))).toBeNull();
});

it.each([
  [{ p1csl: 1000, p1csh: 10000 }, { p1csl: 5000, p1csh: 20000 }, 'p1csh=20000', 'p1csl=5000'],
  [{ p1wsl: 5000, p1wsh: 20000 }, { p1wsh: 10000, p1wsl: 1000 }, 'p1wsl=1000', 'p1wsh=10000'],
] as const)('keeps the wider PWM range after a second-write refusal from %j', async (before, after, first, second) => {
  const rig = new Rig();
  Object.assign(rig.current, before);
  const plan = planSettingsWrite('tinyg-en', Object.entries(after).map(([key, value]) => ({ key, value })), before);
  if (!plan.ok) throw new Error('Expected valid speed endpoints');
  const run = rig.applier.apply(plan.changes);
  await tick();
  expect(rig.calls.at(-1)).toBe('write ' + first);
  rig.finish('verified');
  await tick();
  expect(rig.calls.at(-1)).toBe('write ' + second);
  rig.finish('refused', 'The board must be idle.');
  expect(await run).toMatchObject({ kind: 'failed', steps: [{ status: 'verified' }, { status: 'failed' }] });
});

it.each(['switchCheck', 'awaitingRead', 'restoreRequired'] as const)('rejects a locked %s Apply before starting or downloading its backup', async phase => {
  const r = new Rig();
  r.applier.onSnapshot(snap({ identity: r.identity() }), { boardId: r.boardId!, phase,
    differences: [{ key: 'xvm', backup: 123, board: 16000 }], switchesChanged: true, inputs: [], baselineKeys: 1 });
  const result = r.applier.apply([change('xvm', 16000, 15000)]);
  await tick();
  expect(r.calls).toEqual([]);
  expect(await result).toMatchObject({ kind: 'failed', steps: [], backupName: null });
});

it('allows the exact backed-up value through the normal backup and write path', async () => {
  const r = new Rig();
  r.applier.onSnapshot(snap({ identity: r.identity() }), { boardId: r.boardId!, phase: 'restoreRequired',
    differences: [{ key: 'xvm', backup: 15000, board: 16000 }], switchesChanged: false, inputs: [], baselineKeys: 1 });
  const result = r.applier.apply([change('xvm', 16000, 15000)]);
  await tick();
  expect(r.backups).toBe(1);
  r.finish('verified');
  expect(await result).toMatchObject({ kind: 'done' });
});

it('keeps the backup and write for the confirmed missing homing input', async () => {
  const r = new Rig();
  const board = snap({ identity: r.identity() });
  r.current.zsx = 1;
  const changes = [change('zsx', 1, 0)];
  authorizeMissingSwitch(changes, board);
  r.applier.onSnapshot(board, { boardId: r.boardId!, phase: 'switchCheck',
    inputs: [{ disableKey: 'zsx', input: 6, label: 'Z max', seenOpen: true, seenClosed: false }],
    differences: [], switchesChanged: true, baselineKeys: 1 });
  const result = r.applier.apply(changes);
  await tick();
  expect(r.backups).toBe(1);
  r.finish('verified');
  expect(await result).toMatchObject({ kind: 'done' });
});
