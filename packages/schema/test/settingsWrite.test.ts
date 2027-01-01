/**
 * Settings-write planning (SAFETY §4.6, H57-H63, amendment 2026-11-02): order
 * (communication settings last, jv very last), high-risk classification and
 * consequence text, read-back precision, and restore by token name.
 */
import { describe, expect, it } from 'vitest';
import { COMMS_KEYS, settingsSchemaFor, categoryOf, changeRisk, orderWrites, planSettingsWrite, readBackMatches, restoreChanges, sameSetting } from '../src/index.ts';

const BOARD = {
  xvm: 16000, xfr: 2000, xtn: 0, xtm: 300, xjm: 5000, xsn: 3, xsx: 2, ysn: 3, ysx: 2, zsn: 0, zsx: 3, asn: 0, asx: 0,
  st: 0, sl: 0, '1po': 0, '1ma': 0, '1sa': 1.8, '1mi': 8, '1tr': 40, xam: 1, spep: 1, fb: 450.01, id: 'X', hv: 8,
};

describe('orderWrites', () => {
  it('keeps the given order but puts js ee ec ej ex rxm last, in that order, and jv very last', () => {
    const keys = ['jv', 'rxm', 'xvm', 'ex', 'js', 'yfr', 'ec', 'ee', 'ej', '1po'].map((key) => ({ key }));
    expect(orderWrites(keys).map((k) => k.key)).toEqual(['xvm', 'yfr', '1po', ...COMMS_KEYS, 'jv']);
    expect(orderWrites([{ key: 'b' }, { key: 'a' }]).map((k) => k.key)).toEqual(['b', 'a']);
  });
});

// Shared tokens have the same category on every build. Include even the unclassified keys explicitly.
const expectedKeys = {
  other: [
    '$', '1', '2', '3', '4', '_cs', '_cs1', '_cs2', '_cs3', '_cs4', '_dam', '_es',
    '_es1', '_es2', '_es3', '_es4', '_fe', '_fe1', '_fe2', '_fe3', '_fe4', '_ps', '_ps1', '_ps2',
    '_ps3', '_ps4', '_te', '_tea', '_teb', '_tec', '_tex', '_tey', '_tez', '_tr', '_tra', '_trb',
    '_trc', '_trx', '_try', '_trz', '_ts', '_ts1', '_ts2', '_ts3', '_ts4', '_xs', '_xs1', '_xs2',
    '_xs3', '_xs4', 'a', 'adc3', 'admo', 'alarm', 'b', 'baud', 'boot', 'c', 'clear', 'clr',
    'cof', 'com', 'coor', 'coph', 'ct', 'cycs', 'defa', 'dist', 'er', 'fb', 'fd', 'feed',
    'frmo', 'fstk', 'fv', 'g28', 'g28a', 'g28b', 'g28c', 'g28x', 'g28y', 'g28z', 'g30', 'g30a',
    'g30b', 'g30c', 'g30x', 'g30y', 'g30z', 'g54', 'g54a', 'g54b', 'g54c', 'g54x', 'g54y', 'g54z',
    'g55', 'g55a', 'g55b', 'g55c', 'g55x', 'g55y', 'g55z', 'g56', 'g56a', 'g56b', 'g56c', 'g56x',
    'g56y', 'g56z', 'g57', 'g57a', 'g57b', 'g57c', 'g57x', 'g57y', 'g57z', 'g58', 'g58a', 'g58b',
    'g58c', 'g58x', 'g58y', 'g58z', 'g59', 'g59a', 'g59b', 'g59c', 'g59x', 'g59y', 'g59z', 'g92',
    'g92a', 'g92b', 'g92c', 'g92x', 'g92y', 'g92z', 'gc', 'gco', 'gdi', 'gpa', 'gpl', 'gun',
    'h', 'help', 'hold', 'hom', 'homa', 'homb', 'homc', 'home', 'homx', 'homy', 'homz', 'hp',
    'hv', 'id', 'in', 'in1', 'in2', 'in3', 'in4', 'in5', 'in6', 'in7', 'in8', 'ja',
    'jid', 'jida', 'jidb', 'jidc', 'jidd', 'jog', 'joga', 'jogx', 'jogy', 'jogz', 'line', 'm',
    'm48e', 'ma', 'macs', 'mcp', 'md', 'me', 'mfc', 'mfe', 'mfo', 'mfoe', 'momo', 'mots',
    'mpo', 'mpoa', 'mpob', 'mpoc', 'mpox', 'mpoy', 'mpoz', 'msg', 'mt', 'n', 'net', 'o',
    'ofs', 'ofsa', 'ofsb', 'ofsc', 'ofsx', 'ofsy', 'ofsz', 'os', 'p1', 'p1cph', 'p1cpl',
    'p1frq', 'p1pof', 'p1wph', 'p1wpl', 'panic', 'path', 'plan', 'pos', 'posa',
    'posb', 'posc', 'posx', 'posy', 'posz', 'prb', 'prba', 'prbb', 'prbc', 'prbe', 'prbx', 'prby',
    'prbz', 'pwr', 'pwr1', 'pwr2', 'pwr3', 'pwr4', 'q', 'qf', 'qi', 'qo', 'qr', 'qv',
    'rt', 'rtfi', 'rtflf', 'rtflk', 'rtflm', 'rtflp', 'rtfs', 'rthb', 'rtqt', 'rtup', 'rx', 'scp',
    'se00', 'se01', 'se02', 'se03', 'se04', 'se05', 'se06', 'se07', 'se08', 'se09', 'se10', 'se11',
    'se12', 'se13', 'se14', 'se15', 'se16', 'se17', 'se18', 'se19', 'se20', 'se21', 'se22', 'se23',
    'se24', 'se25', 'se26', 'se27', 'se28', 'se29', 'set', 'shutd', 'si', 'spc', 'spd', 'spde',
    'spe', 'spph', 'sps', 'sr', 'srs', 'ssc', 'sse', 'sso', 'ssoe', 'stat', 'sv', 'sys',
    'test', 'tid', 'tool', 'tv', 'txt', 'uda', 'uda0', 'uda1', 'uda2', 'uda3', 'udb', 'udb0',
    'udb1', 'udb2', 'udb3', 'udc', 'udc0', 'udc1', 'udc2', 'udc3', 'udd', 'udd0', 'udd1', 'udd2',
    'udd3', 'unit', 'vel', 'x', 'y', 'z',
  ],
  motorMap: [
    '1ma', '2ma', '3ma', '4ma',
  ],
  scale: [
    '1mi', '1sa', '1tr', '2mi', '2sa', '2tr', '3mi', '3sa', '3tr', '4mi', '4sa', '4tr',
  ],
  motor: [
    '1pm', '1po', '2pm', '2po', '3pm', '3po', '4pm', '4po',
  ],
  axisMode: [
    'aam', 'bam', 'cam', 'xam', 'yam', 'zam',
  ],
  motion: [
    'afr', 'ajd', 'ajm', 'ara', 'avm', 'bfr', 'bjd', 'bjm', 'bra', 'bvm', 'cfr', 'cjd',
    'cjm', 'cra', 'cvm', 'xfr', 'xjd', 'xjm', 'xvm', 'yfr', 'yjd', 'yjm', 'yvm', 'zfr',
    'zjd', 'zjm', 'zvm',
  ],
  homing: [
    'ajh', 'alb', 'alv', 'asv', 'azb', 'xjh', 'xlb', 'xlv', 'xsv', 'xzb', 'yjh', 'ylb',
    'ylv', 'ysv', 'yzb', 'zjh', 'zlb', 'zlv', 'zsv', 'zzb',
  ],
  switch: [
    'asn', 'asx', 'st', 'xsn', 'xsx', 'ysn', 'ysx', 'zsn', 'zsx',
  ],
  travel: [
    'atm', 'atn', 'btm', 'btn', 'ctm', 'ctn', 'sl', 'xtm', 'xtn', 'ytm', 'ytn', 'ztm',
    'ztn',
  ],
  comms: [
    'ec', 'ee', 'ej', 'ex', 'js', 'jv', 'rxm',
  ],
  spindleRange: ['p1csl', 'p1csh', 'p1wsl', 'p1wsh'],
  polarity: [
    'prbp', 'spdp', 'spep',
  ],
};

it('assigns every vendored setting its expected category on each build', () => {
  const schemas = [
    settingsSchemaFor('tinyg-en'), settingsSchemaFor('tinyg-440'), settingsSchemaFor('tinyg-449-stock'),
    settingsSchemaFor('tinyg-en', 450.05), settingsSchemaFor('tinyg-en', 450.06),
  ];
  const entries = Object.entries(expectedKeys).flatMap(([category, keys]) => keys.map(key => [key, category] as const));
  const expected = new Map(entries);
  expect(expected.size).toBe(entries.length);
  const seen = new Set<string>();
  for (const schema of schemas) {
    for (const key of schema.settings.keys()) {
      seen.add(key);
      expect(categoryOf(key), `${schema.dialectId} ${key}`).toBe(expected.get(key));
    }
  }
  expect(seen).toEqual(new Set(expected.keys()));
});

it('distinguishes special risk keys from unknown or malformed names', () => {
  const special = {
    spdp: 'polarity', prbp: 'polarity', xlv: 'homing', xzb: 'homing', xjh: 'homing', xlb: 'homing',
    xtn: 'travel', '6pl': 'motor', '5ma': 'motorMap', cra: 'motion', '7ma': 'other', '0pl': 'other',
    '': 'other', XSN: 'other', ' spdp': 'other', unknown: 'other', xunknown: 'other', '1unknown': 'other',
  };
  for (const [key, category] of Object.entries(special)) expect(categoryOf(key), key).toBe(category);
});

describe('changeRisk', () => {
  it('names the categories that need the high-risk confirmation', () => {
    expect(categoryOf('st')).toBe('switch');
    expect(categoryOf('xsn')).toBe('switch');
    expect(categoryOf('zsx')).toBe('switch');
    expect(categoryOf('xsv')).toBe('homing');
    expect(categoryOf('1po')).toBe('motor');
    expect(categoryOf('2pm')).toBe('motor');
    expect(categoryOf('3ma')).toBe('motorMap');
    expect(categoryOf('aam')).toBe('axisMode');
    expect(categoryOf('ytm')).toBe('travel');
    expect(categoryOf('sl')).toBe('travel');
    expect(categoryOf('ee')).toBe('comms');
    expect(categoryOf('jv')).toBe('comms');
    expect(categoryOf('spep')).toBe('polarity');
    expect(categoryOf('xvm')).toBe('motion');
    for (const key of ['st', 'xsn', 'xlb', '1po', '1pm', '1ma', 'xam', 'xtn', 'sl', 'ee', 'spep', 'prbp']) expect(changeRisk('tinyg-en', key, 0, 1).highRisk, key).toBe(true);
    expect(changeRisk('tinyg-en', 'os', 0, 1).highRisk).toBe(false);
    expect(changeRisk('tinyg-en', 'xvm', 16000, 15000).highRisk).toBe(false);
    expect(changeRisk('tinyg-en', '1sa', 1.8, 0.9)).toMatchObject({ highRisk: false, afterWrite: 'W20' });
  });

  it('the switch-type consequence says what goes wrong and to test each switch', () => {
    const r = changeRisk('tinyg-en', 'st', 0, 1);
    expect(r.consequence).toMatch(/always pressed or never pressed/);
    expect(r.consequence).toMatch(/Test each switch after applying/);
    expect(changeRisk('tinyg-en', 'xsn', 3, 0).consequence).toMatch(/X min switch/);
    expect(changeRisk('tinyg-en', '1po', 0, 1).consequence).toMatch(/turn the other way/);
  });

  it('a switch consequence follows the direction of the change (review finding 10)', () => {
    const on = changeRisk('tinyg-en', 'xsn', 0, 3).consequence ?? '';
    expect(on).toBe('Changing the X min switch from Off to Homing and limit: it will now stop the machine at the end of travel, and homing will use it. Test this switch after applying.');
    expect(on).not.toMatch(/turned off/);
    expect(changeRisk('tinyg-en', 'xsn', 3, 1).consequence).toBe('Changing the X min switch from Homing and limit to Homing: it will no longer stop the machine at the end of travel. Test this switch after applying.');
    expect(changeRisk('tinyg-en', 'xsn', 1, 0).consequence).toBe('Changing the X min switch from Homing to Off: homing will no longer use it. Test this switch after applying.');
    expect(changeRisk('tinyg-en', 'xsx', 0, 4).consequence).toBe('Changing the X max switch from Off to Probe: it will now be read as the probe input. Test this switch after applying.');
    expect(changeRisk('tinyg-en', 'xsn', undefined, 3).consequence).toContain('not read to Homing and limit: this changes whether it stops the machine at the end of travel or is used for homing.');
  });

  it('a microstep change is high risk, with the typed confirmation, and says every move goes a different distance (owner walk 2026-11-19)', () => {
    for (const m of ['1', '2', '3', '4']) {
      const r = changeRisk('tinyg-en', `${m}mi`, 8, 4);
      expect(r.highRisk).toBe(true);
      expect(r.consequence).toMatch(/every move on its axis travels a different distance/);
    }
  });

  it('a doubled velocity needs the typed confirmation (overlay increaseFactor)', () => {
    expect(changeRisk('tinyg-en', 'xvm', 1000, 2500).highRisk).toBe(true);
  });
});

describe('planSettingsWrite', () => {
  it('retains explicitly entered motor angles through normal screening without changing restore or read-back', () => {
    const board = { ...BOARD, '1sa': 0.028 };
    const angle = { key: '1sa', value: 0.028125 };
    expect(readBackMatches('tinyg-en', angle.key, angle.value, board['1sa'])).toBe(true);
    expect(planSettingsWrite('tinyg-en', [angle], board)).toEqual({ ok: true, changes: [] });
    expect(planSettingsWrite('tinyg-en', [{ ...angle, hand: true }, { key: '1mi', value: 8, hand: true }], board))
      .toMatchObject({ ok: true, changes: [{ key: '1sa', to: angle.value }] });
    expect(planSettingsWrite('tinyg-en', [{ ...angle, hand: true, value: -1 }], board).ok).toBe(false);
  });

  it('drops values equal to the board, screens the rest, orders them and describes each change', () => {
    const plan = planSettingsWrite('tinyg-en', [{ key: 'xvm', value: 16000 }, { key: 'xfr', value: 1500 }, { key: 'st', value: 1 }], BOARD);
    if (!plan.ok) throw new Error(JSON.stringify(plan.refused));
    expect(plan.changes.map((c) => c.key)).toEqual(['xfr', 'st']);
    expect(plan.changes[0]).toMatchObject({ from: 2000, to: 1500, words: '2000 mm/min → 1500 mm/min' });
    expect(plan.changes[1]?.risk.highRisk).toBe(true);
  });

  it('refuses the whole plan for any forbidden or out-of-range value', () => {
    expect(planSettingsWrite('tinyg-en', [{ key: 'xfr', value: 1500 }, { key: 'hv', value: 9 }], BOARD).ok).toBe(false);
    expect(planSettingsWrite('tinyg-en', [{ key: '1mi', value: 3 }], BOARD).ok).toBe(false);
    expect(planSettingsWrite('tinyg-en', [{ key: 'xtn', value: 400 }], BOARD).ok).toBe(false);
    expect(planSettingsWrite('tinyg-449-stock', [{ key: 'xfr', value: 1500 }], BOARD).ok).toBe(false);
  });
});

describe('read-back and restore', () => {
  it('compares at the table precision', () => {
    expect(readBackMatches('tinyg-en', 'xvm', 1234, 1234.0)).toBe(true);
    expect(readBackMatches('tinyg-en', 'xvm', 1234, 1200)).toBe(false);
    expect(readBackMatches('tinyg-en', 'xvm', 1234, null)).toBe(false);
    expect(readBackMatches('tinyg-en', '1sa', 1.8, 1.8000001)).toBe(true);
    expect(sameSetting('tinyg-en', 'id', 'a', 'a')).toBe(true);
  });

  it('restores by token name, skipping identity, readouts, forbidden and unreviewed keys, and values already on the board', () => {
    const backup = { xvm: 12000, xfr: 2000, fb: 449.01, hv: 7, id: 'OTHER', baud: 5, spe: 1, ex: 2, jv: 1, rthb: 1, rtfi: 5, rtflk: 1, si: 250, xyz: 1, gun: 'x', zjm: 800 };
    const r = restoreChanges('tinyg-en', backup, BOARD);
    expect(r.changes).toEqual([{ key: 'xvm', value: 12000 }, { key: 'zjm', value: 800 }]);
    expect(r.same).toBe(1);
    const skipped = Object.fromEntries(r.skipped.map((s) => [s.key, s.reason]));
    expect(skipped['fb']).toMatch(/identity/);
    expect(skipped['hv']).toMatch(/identity/);
    expect(skipped['id']).toMatch(/identity/);
    expect(skipped['baud']).toMatch(/identity/);
    expect(skipped['spe']).toMatch(/read-only/);
    expect(skipped['rthb']).toMatch(/read-only/);
    expect(skipped['rtfi']).toMatch(/read-only/);
    expect(skipped['rtflk']).toMatch(/read-only/);
    expect(skipped['ex']).toMatch(/forbidden/);
    expect(skipped['jv']).toMatch(/forbidden/);
    expect(skipped['si']).toMatch(/not reviewed/);
    expect(skipped['xyz']).toMatch(/not a setting/);
    expect(skipped['gun']).toMatch(/not a number/);
  });
});

it('classifies motor and axis suffixes only within the supported key ranges', () => {
  expect(['1po', '6pm', '6pl', '6ma', '1sa', '1tr', '6mi'].map(categoryOf))
    .toEqual(['motor', 'motor', 'motor', 'motorMap', 'scale', 'scale', 'scale']);
  expect(['xvm', 'yfr', 'zjm', 'bjd', 'cra'].map(categoryOf)).toEqual(Array(5).fill('motion'));
  expect(['', '0mi', '7mi', '1', '1MI', '6xx', 'x', 'xother', 'Xvm', 'dvm'].map(categoryOf))
    .toEqual(Array(10).fill('other'));
});

it.each([['zsn','zsx'],['zsx','zsn']] as const)('releases %s before moving homing to %s', (oldSide, newSide) => {
  const board = { ...BOARD, [oldSide]: 3, [newSide]: 0 };
  const plan = planSettingsWrite('tinyg-en', [{ key: newSide, value: 1 }, { key: 'xfr', value: 1400 }, { key: oldSide, value: 2 }], board);
  expect(plan.ok && plan.changes.map(c => c.key)).toEqual([oldSide, 'xfr', newSide]);
});

it.each(['zsx', 'xsx'])('releases the probe before assigning %s', next => {
  const board = { ...BOARD, zsn: 4, [next]: 0 };
  const plan = planSettingsWrite('tinyg-en', [{ key: next, value: 4 }, { key: 'xfr', value: 1400 }, { key: 'zsn', value: 0 }], board);
  expect(plan.ok && plan.changes.map(c => c.key)).toEqual(['zsn', 'xfr', next]);
});

describe('EN spindle PWM range', () => {
  const board = { p1csl: 1000, p1csh: 2000, p1wsl: 1000, p1wsh: 2000 };
  const plan = (values: Record<string, number>) => planSettingsWrite('tinyg-en', Object.entries(values).map(([key, value]) => ({ key, value })), board);
  it.each(['p1csl', 'p1csh', 'p1wsl', 'p1wsh'])('requires C5 and a known ordered pair for %s', key => {
    expect(plan({ [key]: 1500 })).toMatchObject({ ok: true, changes: [{ risk: { highRisk: true } }] });
    expect(changeRisk('tinyg-en', key, board[key as keyof typeof board], 1500).consequence).toContain('rpm');
    expect(planSettingsWrite('tinyg-en', [{ key, value: 1500 }], {})).toMatchObject({ ok: false });
    for (const value of [-1, 100001, 1500.5, key.endsWith('l') ? 2000 : 1000]) expect(plan({ [key]: value }).ok).toBe(false);
  });
  it('widens before narrowing and leaves duty and frequency read only', () => {
    expect(plan({ p1csl: 5000, p1csh: 18000 })).toMatchObject({ ok: true, changes: [{ key: 'p1csh' }, { key: 'p1csl' }] });
    expect(plan({ p1wsh: 900, p1wsl: 0 })).toMatchObject({ ok: true, changes: [{ key: 'p1wsl' }, { key: 'p1wsh' }] });
    for (const key of ['p1frq', 'p1cpl', 'p1cph', 'p1wpl', 'p1wph', 'p1pof']) expect(plan({ [key]: 1 }).ok).toBe(false);
  });
});

describe('spindle ranges in settings backups', () => {
  const board = { p1csl: 1000, p1csh: 2000, p1wsl: 800, p1wsh: 5000 };
  it.each([[0, 0], [2000, 1500], [1, 100001], [10.5, 2000], [-1, 3000], [10, undefined], [undefined, 4000]] as const)(
    'never proposes an endpoint of an unusable pair %s / %s', (low, high) => {
      const backup = { ...(low === undefined ? {} : { p1csl: low }), ...(high === undefined ? {} : { p1csh: high }), p1wsl: 0, p1wsh: 5000 };
      const result = restoreChanges('tinyg-en', backup, board);
      expect(result.changes).toEqual([{ key: 'p1wsl', value: 0 }]);
      expect(result.skipped.map(s => s.key).sort()).toEqual(Object.keys(backup).filter(k => k.startsWith('p1cs')).sort());
    });
  it('widens first on downward restore and resumes from the verified end', () => {
    const backup = { p1wsl: 500, p1wsh: 4000 };
    expect(restoreChanges('tinyg-en', backup, board).changes.map(c => c.key)).toEqual(['p1wsl','p1wsh']);
    expect(restoreChanges('tinyg-en', backup, { ...board, p1wsl: 500 }).changes).toEqual([{ key: 'p1wsh', value: 4000 }]);
  });
});
