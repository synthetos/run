/** Safe Z after Stop job on the page: whose choice counts, what the worker is told, the field, and the strip's words. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import type { MachineProfile } from '@synthetos/library';
import { liftMessage, parseLiftMessage, type LiftSetting, type LiftView } from '../src/machine-worker/liftMessage.ts';
import { chooseSafeZ, hasSafeZChoice, safeZChanges, safeZChoice, safeZSetting } from '../src/workspace/safeZChoice.ts';
import { stripStatus } from '../src/workspace/status.ts';
import { SafeZField } from '../src/workspace/views/SafeZField.tsx';
import type { StorageLike } from '../src/workspace/storage.ts';
import { JobStatus } from '../src/workspace/views/JobStatusCard.ts';
import { job, liveModel, snap } from './jobFixtures.ts';

const BOARD = 'SIM-EN-0001';
const RANGE = { min: -20, max: 4 };
const M: MachineProfile = { id: 'm-1', name: 'Bench', templateId: 'custom', drive: 'any', travel: { x: 300, y: 300, z: 80 }, spindle: '', createdAt: '2026-11-18T00:00:00.000Z', revision: 3 };
const lift: LiftView = { range: RANGE, homesAtTop: true };
const NOT_AT_TOP: LiftView = { range: RANGE, homesAtTop: false };
const board = (more: Record<string, unknown> = {}) => snap({ epoch: 7, lift, ...more });

class Disk implements StorageLike {
  readonly items = new Map<string, string>();
  getItem(key: string): string | null { return this.items.get(key) ?? null; }
  setItem(key: string, value: string): void { this.items.set(key, value); }
}

let disk: Disk;
beforeEach(() => {
  disk = new Disk();
  vi.stubGlobal('localStorage', disk);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the choice', () => {
  it('is Automatic until another is made, for this machine and this board only', () => {
    expect(safeZChoice('m-1', BOARD)).toBe('automatic');
    expect(hasSafeZChoice('m-1', BOARD)).toBe(false);
    const before = safeZChanges.value;
    chooseSafeZ('m-1', BOARD, 'off');
    expect(safeZChanges.value).toBe(before + 1);
    expect(safeZChoice('m-1', BOARD)).toBe('off');
    expect(hasSafeZChoice('m-1', BOARD)).toBe(true);
    expect(safeZChoice('m-2', BOARD)).toBe('automatic');
    expect(safeZChoice('m-1', 'other')).toBe('automatic');
    chooseSafeZ('m-1', BOARD, { z: 2.5 });
    expect(safeZChoice('m-1', BOARD)).toEqual({ z: 2.5 });
  });

  it('is Off when what was stored cannot be read', () => {
    chooseSafeZ('m-1', BOARD, 'off');
    const [key] = disk.items.keys();
    for (const bad of ['{', '"up"', '{"z":"4"}', '{"z":4,"x":1}', 'null']) {
      disk.items.set(key as string, bad);
      expect(safeZChoice('m-1', BOARD), bad).toBe('off');
    }
    const broken: StorageLike = { getItem: () => { throw new Error('blocked'); }, setItem: () => undefined };
    expect(safeZChoice('m-1', BOARD, broken)).toBe('off');
    expect(hasSafeZChoice('m-1', BOARD, broken)).toBe(false);
    expect(safeZChoice('m-1', BOARD, null)).toBe('off');
  });

  it('lasts for the page when this browser refuses to store it', () => {
    const full: StorageLike = { getItem: () => null, setItem: () => { throw new Error('full'); } };
    chooseSafeZ('m-9', BOARD, 'off', full);
    expect(safeZChoice('m-9', BOARD, full)).toBe('off');
    chooseSafeZ('m-9', BOARD, 'automatic', disk);
    expect(safeZChoice('m-9', BOARD, disk)).toBe('automatic');
    chooseSafeZ('m-8', BOARD, { z: 1 }, null);
    expect(safeZChoice('m-8', BOARD, null)).toEqual({ z: 1 });
  });
});

describe('what the worker is told', () => {
  it('nothing on a board that may not lift', () => {
    expect(safeZSetting(undefined, M)).toBeNull();
    expect(safeZSetting(snap(), M)).toBeNull();
    expect(safeZSetting(board({ identity: null }), M)).toBeNull();
  });

  it('the choice for the selected machine, and Off without a machine for this board', () => {
    const link = { epoch: 7, board: BOARD };
    expect(safeZSetting(board(), M)).toEqual({ ...link, profile: 'm-1', revision: 3, choice: 'automatic' });
    const { revision: _none, ...plain } = M;
    expect(safeZSetting(board(), { ...plain, boardId: BOARD })).toMatchObject({ revision: 1, choice: 'automatic' });
    for (const other of [null, { ...M, boardId: 'other' }]) expect(safeZSetting(board(), other)).toEqual({ ...link, profile: 'none', revision: 0, choice: 'off' });
  });

  it('takes exactly one setting, and nothing that asks for more', () => {
    const setting: LiftSetting = { epoch: 7, board: BOARD, profile: 'm-1', revision: 3, sequence: 1, choice: { z: 2 } };
    expect(parseLiftMessage(liftMessage(setting))).toEqual(setting);
    expect(parseLiftMessage(liftMessage({ ...setting, choice: 'off' }))).toEqual({ ...setting, choice: 'off' });
    const good = liftMessage(setting);
    for (const bad of [null, 'off', { ...good, line: 'G0 Z4' }, { ...good, kind: 'lift' }, { ...good, board: '' }, { ...good, profile: 'x'.repeat(201) },
      { ...good, epoch: -1 }, { ...good, revision: 1.5 }, { ...good, sequence: '1' }, { ...good, choice: 'up' }, { ...good, choice: { z: Number.NaN } }]) {
      expect(parseLiftMessage(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('the field', () => {
  const show = (snapshot: Parameters<typeof liveModel>[0], machine: MachineProfile = M) => renderToString(h(SafeZField, { machine, view: liveModel(snapshot).model.live.value }));

  it('shows Automatic with its height, and says what it does', () => {
    const html = show(board());
    expect(html).toContain('Safe Z after Stop job');
    expect(html).toMatch(/<option[^>]*selected[^>]*>Automatic/);
    expect(html).toContain('1 mm below the top of Z travel after homing Z on this connection.');
    expect(html).toContain('Choose Off if the tool can’t lift straight out.');
    expect(html).not.toContain('Safe Z (machine mm)');
  });

  it('shows Off as a choice, and a height with what is wrong with it', () => {
    chooseSafeZ('m-1', BOARD, 'off');
    expect(show(board())).toMatch(/<option[^>]*selected[^>]*>Off/);
    chooseSafeZ('m-1', BOARD, { z: 2 });
    expect(show(board())).toContain('Safe Z (machine mm)');
    expect(show(board())).not.toContain('Safe Z is outside Z travel.');
    chooseSafeZ('m-1', BOARD, { z: 5 });
    expect(show(board())).toContain('Safe Z is outside Z travel.');
  });

  it('is unavailable on a machine that cannot home Z at its top: Off, one short line, nothing to choose', () => {
    const html = show(board({ lift: NOT_AT_TOP }));
    expect(html).toMatch(/<select[^>]*disabled/);
    expect(html).toMatch(/<option[^>]*selected[^>]*>Off/);
    expect(html).toContain('Needs a Z homing switch at the top.');
    expect(html).not.toContain('1 mm below');
    expect(html).not.toContain('Choose Off');
  });

  it('keeps a Custom height chosen there, and lets it be turned off', () => {
    chooseSafeZ('m-1', BOARD, { z: 2 });
    const html = show(board({ lift: NOT_AT_TOP }));
    expect(html).not.toMatch(/<select[^>]*disabled/);
    expect(html).toMatch(/<option[^>]*disabled[^>]*>Automatic/);
    expect(html).toMatch(/<option[^>]*selected[^>]*>Custom/);
    expect(html).toContain('Needs a Z homing switch at the top.');
  });

  it('claims nothing about a machine whose Z switches are not read', () => {
    const html = show(board({ lift: { range: null, homesAtTop: null } }));
    expect(html).not.toContain('Needs a Z homing switch');
    expect(html).not.toMatch(/<select[^>]*disabled/);
  });

  it('is not there on a board that may not lift, nor for a machine of another board', () => {
    expect(show(snap())).toBe('');
    expect(show(board(), { ...M, boardId: 'other' })).toBe('');
    expect(renderToString(h(SafeZField, { machine: { ...M, boardId: BOARD }, view: null }))).toBe('');
  });

  it('asks to connect when the choice was made before and no board is there', () => {
    chooseSafeZ('m-1', BOARD, { z: 2 });
    expect(renderToString(h(SafeZField, { machine: { ...M, boardId: BOARD }, view: null }))).toContain('Connect to check Safe Z.');
  });
});

describe('the strip', () => {
  const strip = (more: Record<string, unknown>) => stripStatus(liveModel(board({ job: null, ...more })).model.live.value, null).text;
  const stopped = { motion: { kind: 'stopped', text: 'Stopped: queue cleared, spindle and coolant off', at: 1 } };

  it('says when Z lifts, and before that what a stop always says', () => {
    expect(strip({ base: 'STOPPING_JOB', lift: { range: RANGE, outcome: 'lifting' } })).toBe('Lifting to Safe Z…');
    expect(strip({ base: 'STOPPING_JOB' })).toBe('Clearing the queue, then spindle and coolant off.');
  });

  it('the job card has the whole sentence, for a stopped job only, until something else moves', () => {
    const card = (more: Record<string, unknown>, phase = 'stopped') =>
      renderToString(h(JobStatus, { model: liveModel(board({ job: job({ phase, startedAt: 1, message: 'Stopped at line 8' } as never), notices: stopped, ...more })).model }));
    const not = { lift: { range: RANGE, outcome: 'unavailable' } };
    expect(card(not)).toContain('Stopped at line 8<br/>Safe Z lift unavailable. Check clearance before restarting.');
    expect(card({ lift: { range: RANGE, outcome: 'atHeight' } })).toContain('<br/>Z is at or above Safe Z.');
    expect(card({})).not.toContain('Safe Z');
    expect(card(not, 'done')).not.toContain('Safe Z');
    expect(card({ ...not, notices: { motion: { kind: 'done', text: 'Jog done', at: 2 } } })).not.toContain('Safe Z');
  });

  it('says how it ended, until something else moves', () => {
    const at = { range: RANGE, outcome: 'atHeight' };
    const not = { range: RANGE, outcome: 'unavailable' };
    expect(strip({ notices: stopped, lift: at })).toBe('Z is at or above Safe Z.');
    expect(strip({ notices: stopped, lift: not })).toBe('Safe Z lift unavailable.');
    expect(strip({ notices: stopped })).toBe('Stopped: queue cleared, spindle and coolant off');
    expect(strip({ notices: { motion: { kind: 'done', text: 'Jog done', at: 2 } }, lift: at })).toBe('Jog done');
    expect(strip({ notices: stopped, lift: not, overlays: ['UNKNOWN'] })).toMatch(/^Safe Z lift unavailable\. .+ not homed/);
  });
});
