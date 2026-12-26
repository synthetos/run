import { clip, isScriptExtension } from './scanFiles.ts';
import type { ScanFinding } from './scanTypes.ts';

/** URL schemes the bundle may use besides relative URLs (ROADMAP P0-13). */
export const ALLOWED_URL_SCHEMES: readonly string[] = ['data', 'blob'];

/**
 * Web Lock name prefixes (P1-06, SAFETY §4.3 `synthetos-machine:<board id>`,
 * and its tab owner lock `synthetos-tab:<token>:<machine lock>`, ownerLock.ts)
 * that look like a scheme to the JavaScript string-literal rule. Exempt in
 * JavaScript string literals only (never in markup or CSS), exact and
 * case-sensitive. Residual: the rule cannot tell such a literal used as a
 * lock name from one assigned to `href`; no handler is registered for it.
 */
export const LOCK_NAME_PREFIXES: readonly string[] = ['synthetos-machine', 'synthetos-tab'];

/** A URL scheme (RFC 3986 §3.1) followed by `:`. */
const SCHEME = '[A-Za-z][A-Za-z0-9+.-]*';
/** A JavaScript or JSON string literal that starts with `scheme:` and a non-space. */
const LITERAL_SCHEME_RE = new RegExp(`["'\`](${SCHEME}):(?=[^\\s"'\`])`, 'g');
/**
 * HTML attributes whose value is a URL. Other attributes (`style`, `title`,
 * `content`) hold prose or CSS, where `word:` is not a scheme; a URL in
 * `style` is caught by the CSS rule, and one in a meta refresh by `url=`.
 */
const URL_ATTRIBUTES = 'href|src|srcset|action|formaction|poster|data|cite|background|manifest|ping|longdesc|codebase|archive|usemap|icon|xlink:href';
/** A URL attribute value, or a meta-refresh `url=`, that starts with `scheme:`. */
const MARKUP_SCHEME_RE = new RegExp(
  `(?:(?<![A-Za-z0-9_:-])(?:${URL_ATTRIBUTES})\\s*=\\s*["']?|\\burl\\s*=\\s*["']?)\\s*(${SCHEME}):`,
  'gi',
);
/** `url(scheme:...)` and `@import "scheme:..."` in CSS (also inside HTML). */
const CSS_SCHEME_RE = new RegExp(`(?:\\burl\\(\\s*["']?|@import\\s+["'])\\s*(${SCHEME}):`, 'gi');

/** A URL attribute and its value (double-quoted, single-quoted or bare) in markup. */
const URL_ATTRIBUTE_VALUE_RE = new RegExp(`(?<![A-Za-z0-9_:-])(${URL_ATTRIBUTES})\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'gi');
/** A character reference other than `&amp;`: numeric, hex, or any other named one. */
const CHARACTER_REFERENCE_RE = /&(?!amp;)(?:#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[A-Za-z][A-Za-z0-9]*;)/;
/** A CSS quoted string that starts with `//` or `scheme:` and a non-space. */
const CSS_STRING_URL_RE = new RegExp(`["'](\\/\\/|${SCHEME}:(?=[^\\s"']))`, 'g');

/** The URL-attribute rules for markup: character references in a URL, and every `srcset` candidate. */
function markupAttributeFindings(path: string, text: string): ScanFinding[] {
  const findings: ScanFinding[] = [];
  for (const match of text.matchAll(URL_ATTRIBUTE_VALUE_RE)) {
    const name = (match[1] as string).toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    if (CHARACTER_REFERENCE_RE.test(value)) {
      findings.push({ file: path, rule: 'character-reference-in-url', match: clip(match[0]) });
    }
    if (name !== 'srcset') continue;
    // Each candidate is "URL [descriptor]"; the first is already checked by the attribute-start rules.
    for (const candidate of value.split(',').slice(1)) {
      const url = candidate.trim().split(/\s+/)[0] ?? '';
      if (url.startsWith('//')) findings.push({ file: path, rule: 'protocol-relative-url', match: clip(`srcset … ${url}`) });
      const scheme = new RegExp(`^(${SCHEME}):`).exec(url)?.[1]?.toLowerCase();
      if (scheme !== undefined && !ALLOWED_URL_SCHEMES.includes(scheme) && !url.slice(scheme.length + 1).startsWith('//')) {
        findings.push({ file: path, rule: 'url-scheme', match: clip(`srcset … ${url}`) });
      }
    }
  }
  return findings;
}

/** Every quoted string in CSS that starts with `//` or a scheme (image-set, custom properties, ...). */
function cssStringFindings(path: string, text: string): ScanFinding[] {
  const findings: ScanFinding[] = [];
  for (const match of text.matchAll(CSS_STRING_URL_RE)) {
    const lead = match[1] as string;
    const at = (match.index ?? 0) + 1;
    // url("...") and @import "..." are the url-scheme and protocol-relative rules' own; do not report twice.
    if (/(?:url\(\s*|@import\s+)$/i.test(text.slice(Math.max(0, at - 16), at - 1))) continue;
    if (lead === '//') {
      findings.push({ file: path, rule: 'protocol-relative-url', match: clip(text.slice(at, at + 60)) });
      continue;
    }
    const scheme = lead.slice(0, -1).toLowerCase();
    if (ALLOWED_URL_SCHEMES.includes(scheme) || scheme === 'javascript' || scheme === 'vbscript' || text.startsWith('//', at + lead.length)) continue;
    findings.push({ file: path, rule: 'url-scheme', match: clip(text.slice(at, at + 60)) });
  }
  return findings;
}

/**
 * Reports a scheme the earlier rules have not: not `data:` or `blob:`, not
 * `scheme://` (origin-literal), not `javascript:`/`vbscript:` (script-url).
 */
function schemeFindings(path: string, text: string, re: RegExp): ScanFinding[] {
  const findings: ScanFinding[] = [];
  for (const match of text.matchAll(re)) {
    if (re === LITERAL_SCHEME_RE && LOCK_NAME_PREFIXES.includes(match[1] as string)) continue;
    const scheme = (match[1] as string).toLowerCase();
    const end = (match.index ?? 0) + match[0].length;
    if (ALLOWED_URL_SCHEMES.includes(scheme) || scheme === 'javascript' || scheme === 'vbscript') continue;
    if (text.startsWith('//', end)) continue;
    findings.push({ file: path, rule: 'url-scheme', match: clip(text.slice(match.index ?? 0, end + 30)) });
  }
  return findings;
}

/** The contents of every `<style>` element and `style="..."` attribute of an HTML page, joined. */
function styleText(html: string): string {
  const parts: string[] = [];
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) parts.push(m[1] ?? '');
  for (const m of html.matchAll(/(?<![A-Za-z0-9_:-])style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) parts.push(m[1] ?? m[2] ?? '');
  return parts.join('\n');
}

export function checkUrlSchemes(path: string, text: string, ext: string, findings: ScanFinding[]): void {
  if (isScriptExtension(ext) || ext === '.json' || ext === '.webmanifest') {
    findings.push(...schemeFindings(path, text, LITERAL_SCHEME_RE));
  } else if (ext === '.html' || ext === '.svg' || ext === '.xml') {
    findings.push(...schemeFindings(path, text, MARKUP_SCHEME_RE), ...schemeFindings(path, text, CSS_SCHEME_RE));
    findings.push(...markupAttributeFindings(path, text));
    if (ext === '.html') findings.push(...cssStringFindings(path, styleText(text)));
  } else if (ext === '.css') {
    findings.push(...schemeFindings(path, text, CSS_SCHEME_RE), ...cssStringFindings(path, text));
  }
}
