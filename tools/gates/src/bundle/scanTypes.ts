/** What the scanned tree is for (P1-00). See scan.ts. */
export type ScanTarget = 'production' | 'staging' | 'bench';

export const SCAN_TARGETS: readonly ScanTarget[] = ['production', 'staging', 'bench'];

export function isScanTarget(value: string): value is ScanTarget {
  return (SCAN_TARGETS as readonly string[]).includes(value);
}

export type ScanRule =
  | 'origin-literal'
  | 'protocol-relative-url'
  | 'script-url'
  | 'network-identifier'
  | 'unknown-file-type'
  | 'headers-file'
  | 'empty-bundle'
  | 'testkit-marker'
  | 'mock-serial-port'
  | 'transport-query'
  | 'url-scheme'
  | 'character-reference-in-url'
  | 'web-serial'
  | 'capability-lookup'
  | 'dynamic-import'
  | 'serial-chunk'
  | 'bench-marker'
  | 'bench-marker-missing';

export interface BundleFile {
  /** Path relative to the dist root, with forward slashes. */
  readonly path: string;
  readonly bytes: Uint8Array;
}

export interface ScanFinding {
  readonly file: string;
  readonly rule: ScanRule;
  /** The offending text (truncated), or a short explanation. */
  readonly match: string;
}
