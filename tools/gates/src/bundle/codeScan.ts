import { NAVIGATOR_ALLOWED_PROPERTIES, NAVIGATOR_NAMES, REFLECTIVE_GLOBALS } from '../shared/capabilities.ts';
import { WEB_SERIAL_PROPERTY } from '../shared/webSerialNames.ts';
import { clip } from './scanFiles.ts';
import type { ScanFinding } from './scanTypes.ts';

/**
 * The window aliases the code rules check in built output. `top`, `parent`
 * and the like are not: a minifier may use them as local names, and a
 * lookup through them still needs `navigator` or `Reflect`, which are.
 */
const BUNDLE_GLOBAL_NAMES: readonly string[] = ['globalThis', 'window', 'self'];
const NAME_BOUNDARY_BEFORE = '(?<![A-Za-z0-9_$])';
const NAME_BOUNDARY_AFTER = '(?![A-Za-z0-9_$])';
const NAVIGATOR_TOKEN_RE = new RegExp(`${NAME_BOUNDARY_BEFORE}(?:${NAVIGATOR_NAMES.join('|')})${NAME_BOUNDARY_AFTER}`, 'g');
const GLOBAL_TOKEN_RE = new RegExp(`${NAME_BOUNDARY_BEFORE}(?:${BUNDLE_GLOBAL_NAMES.join('|')})${NAME_BOUNDARY_AFTER}`, 'g');
const REFLECT_TOKEN_RE = new RegExp(`${NAME_BOUNDARY_BEFORE}(?:${REFLECTIVE_GLOBALS.join('|')})${NAME_BOUNDARY_AFTER}`, 'g');
/** A static read of a reviewed navigator property, right after the name. */
const NAVIGATOR_ALLOWED_AFTER_RE = new RegExp(`^\\s*(?:\\?\\.|\\.)\\s*(?:${NAVIGATOR_ALLOWED_PROPERTIES.join('|')})${NAME_BOUNDARY_AFTER}`);
/** The same, with the Web Serial property: in the serial chunk of a target that admits it. */
const NAVIGATOR_SERIAL_ALLOWED_AFTER_RE = new RegExp(
  `^\\s*(?:\\?\\.|\\.)\\s*(?:${[...NAVIGATOR_ALLOWED_PROPERTIES, WEB_SERIAL_PROPERTY].join('|')})${NAME_BOUNDARY_AFTER}`,
);
/** `typeof` right before the name. */
const TYPEOF_BEFORE_RE = /(?<![A-Za-z0-9_$])typeof\s*\(?\s*$/;
/** A static member right after a window alias: `.name`, `?.name`, `["name"]`, `?.[`name`]`. */
const STATIC_MEMBER_AFTER_RE = /^\s*(?:(?:\?\.|\.)\s*[A-Za-z_$]|(?:\?\.)?\s*\[\s*(?:"[^"\\\n]*"|'[^'\\\n]*'|`[^`\\$]*`)\s*\])/;
/** A `.` followed by something that cannot continue code (`window.` at the end of a sentence in a string). */
const PROSE_DOT_AFTER_RE = /^\.(?![\s?.\[A-Za-z0-9_$\\])/;
/** `'name' in` right before a window alias. */
const STATIC_IN_BEFORE_RE = /(?:"[^"\\\n]*"|'[^'\\\n]*'|`[^`\\$]*`)\s*in\s+$/;
/** `import(` as a call (not `.import(` and not a longer name). */
const IMPORT_CALL_RE = /(?<![A-Za-z0-9_$.])import\s*\(/g;
/** A single literal specifier, optionally followed by import attributes. */
const LITERAL_IMPORT_ARGUMENT_RE = /^\s*(?:"[^"\\\n]*"|'[^'\\\n]*'|`[^`\\$]*`)\s*[,)]/;

function allowedGlobalUse(code: string, at: number, length: number): boolean {
  const after = code.slice(at + length, at + length + 200);
  const before = code.slice(Math.max(0, at - 200), at);
  return STATIC_MEMBER_AFTER_RE.test(after) || PROSE_DOT_AFTER_RE.test(after) || TYPEOF_BEFORE_RE.test(before) || STATIC_IN_BEFORE_RE.test(before);
}

/**
 * The `capability-lookup` and `dynamic-import` rules on one piece of
 * JavaScript. `serialAdmitted`: a static `navigator.serial` read is allowed
 * (the serial chunk of a target that admits Web Serial).
 */
export function codeFindings(path: string, code: string, serialAdmitted: boolean): ScanFinding[] {
  const findings: ScanFinding[] = [];
  const near = (index: number, length: number): string => clip(code.slice(index, index + length + 40));
  const navigatorAllowed = serialAdmitted ? NAVIGATOR_SERIAL_ALLOWED_AFTER_RE : NAVIGATOR_ALLOWED_AFTER_RE;
  for (const match of code.matchAll(NAVIGATOR_TOKEN_RE)) {
    const at = match.index ?? 0;
    const after = code.slice(at + match[0].length, at + match[0].length + 40);
    if (navigatorAllowed.test(after) || TYPEOF_BEFORE_RE.test(code.slice(Math.max(0, at - 12), at))) continue;
    findings.push({ file: path, rule: 'capability-lookup', match: near(at, match[0].length) });
  }
  for (const match of code.matchAll(GLOBAL_TOKEN_RE)) {
    const at = match.index ?? 0;
    if (allowedGlobalUse(code, at, match[0].length)) continue;
    findings.push({ file: path, rule: 'capability-lookup', match: near(at, match[0].length) });
  }
  for (const match of code.matchAll(REFLECT_TOKEN_RE)) {
    findings.push({ file: path, rule: 'capability-lookup', match: near(match.index ?? 0, match[0].length) });
  }
  for (const match of code.matchAll(IMPORT_CALL_RE)) {
    const at = match.index ?? 0;
    if (LITERAL_IMPORT_ARGUMENT_RE.test(code.slice(at + match[0].length, at + match[0].length + 300))) continue;
    findings.push({ file: path, rule: 'dynamic-import', match: near(at, match[0].length) });
  }
  return findings;
}

/** The bodies of the inline `<script>` elements of a page (an external one has an empty body). */
export function inlineScripts(markup: string): string[] {
  return [...markup.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].map((m) => m[1] ?? '');
}
