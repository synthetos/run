import { TESTKIT_MARKER } from '../../../../packages/testkit/src/marker.ts';
import { BENCH_MARKER } from '../../../../apps/web/src/channel/benchMarker.ts';
import { WEB_SERIAL_METHODS } from '../shared/webSerialNames.ts';
import { clip, isSerialAsset } from './scanFiles.ts';
import type { ScanFinding, ScanTarget } from './scanTypes.ts';

export { BENCH_MARKER, TESTKIT_MARKER };

/**
 * True when the target admits Web Serial in the serial chunk. Every target does since OD-29 (owner, 2026-11-09:
 * production connects for the users accounts admits); the rule still confines it to `assets/serial/`.
 */
function admitsWebSerial(_target: ScanTarget): boolean {
  return true;
}

/**
 * `transport=` as query text: after a URL delimiter, an opening quote, or
 * regex punctuation (`[?&]transport=`, `(^|&)transport=`). None of these can
 * precede a JavaScript assignment to a `transport` variable or property.
 */
const TRANSPORT_QUERY_TEXT_RE = /[?&#;/"'`\\|()\]]transport\s*=/gi;
/** `params.get("transport")` and friends: reading it from URLSearchParams. */
const TRANSPORT_QUERY_LOOKUP_RE = /\.(?:get|getAll|has)\(\s*["'`]transport["'`]/gi;
const WEB_SERIAL_RE = new RegExp(
  [
    '\\bnavigator\\s*\\??\\.\\s*serial(?![A-Za-z0-9_$])',
    '\\bnavigator\\s*(?:\\?\\.)?\\[\\s*["\'`]serial["\'`]\\s*\\]',
    '["\'`]serial["\'`]\\s*in\\s*navigator\\b',
    `(?<![A-Za-z0-9_$])(?:${WEB_SERIAL_METHODS.join('|')})(?![A-Za-z0-9_$])`,
  ].join('|'),
  'g',
);

export function transportFindings(path: string, text: string, target: ScanTarget): ScanFinding[] {
  const findings: ScanFinding[] = [];
  if (text.includes(TESTKIT_MARKER)) {
    findings.push({ file: path, rule: 'testkit-marker', match: `${TESTKIT_MARKER}: test-kit code is in the bundle` });
  }
  if (target !== 'bench' && text.includes(BENCH_MARKER)) {
    findings.push({ file: path, rule: 'bench-marker', match: `${BENCH_MARKER}: the localhost bench build is never a ${target} artifact` });
  }
  for (const match of text.matchAll(/MockSerialPort/g)) {
    const start = Math.max(0, (match.index ?? 0) - 20);
    findings.push({ file: path, rule: 'mock-serial-port', match: `…${clip(text.slice(start, (match.index ?? 0) + 40))}…` });
  }
  for (const re of [TRANSPORT_QUERY_TEXT_RE, TRANSPORT_QUERY_LOOKUP_RE]) {
    for (const match of text.matchAll(re)) findings.push({ file: path, rule: 'transport-query', match: clip(match[0]) });
  }
  return findings;
}

/** Returns whether the code rules should admit navigator.serial in this chunk. */
export function checkWebSerial(path: string, text: string, target: ScanTarget, findings: ScanFinding[]): boolean {
  const serialAdmitted = admitsWebSerial(target) && isSerialAsset(path);
  if (!serialAdmitted) {
    for (const match of text.matchAll(WEB_SERIAL_RE)) findings.push({ file: path, rule: 'web-serial', match: clip(match[0]) });
  }
  return serialAdmitted;
}
