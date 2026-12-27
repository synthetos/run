/** SAFETY §4.7 steps 1–6. A rejected line never reaches the modal model. */
import type { GcodeRule } from '@synthetos/protocol';
import type { Finding } from './analyze.ts';
import { controllerLineMessage } from './controllerLine.ts';
import { canonicalCode, lexLine, type Word } from './lex.ts';
import { applyCommentRule, findControlByte, isTapeMarker, trimLine } from './text.ts';

export type AddFinding = (line: number, finding: Finding) => void;
type CommentRule = Extract<GcodeRule, { kind: 'textAfterComment' }> | undefined;

export interface ParsedLine {
  readonly lineNo: number;
  readonly code: string;
  readonly words: readonly Word[];
  readonly nWords: readonly Word[];
}

const FIRST_CHARACTER_REJECTS = new Set(['$', '?', 'H', 'h', '{']);

export function parseJobLine(raw: string, lineNo: number, commentRule: CommentRule, add: AddFinding): ParsedLine | undefined {
  const control = findControlByte(raw);
  if (control !== undefined) {
    add(lineNo, { severity: 'block', rule: 'control-byte', message: `the line contains control byte 0x${control.toString(16).padStart(2, '0')}` });
    return;
  }
  const comment = applyCommentRule(raw, commentRule !== undefined);
  if (comment.kind === 'unclosed') {
    add(lineNo, { severity: 'block', rule: 'unclosed-comment', message: 'an unclosed "(" comment: TinyG would drop the rest of the line' });
    return;
  }
  if (comment.kind === 'textAfterComment') {
    // Only reachable when the dialect has the rule.
    add(lineNo, { severity: 'block', rule: (commentRule as { id: string }).id, message: (commentRule as { reason: string }).reason });
    return;
  }
  if (comment.stripped) add(lineNo, { severity: 'change', rule: 'comment-stripped', message: 'comment removed' });
  // TinyG acts on these anywhere in the stream, even inside a comment (firmware maintainer, 2026-11-05: a file
  // with "!" and "~" in comments paused a job and could resume one the user paused). The comment is never sent;
  // the user is told the file carries them.
  const inComment = comment.stripped && !/[!~%]/.test(comment.code) ? /[!~%]/.exec(raw) : null;
  if (inComment !== null) {
    add(lineNo, { severity: 'warn', rule: 'realtime-in-comment', message: `a comment holds "${inComment[0]}", which the controller would act on as a command; Run removes the comment, so it is never sent` });
  }
  const code = trimLine(comment.code);
  if (code === '') {
    add(lineNo, { severity: 'change', rule: 'dropped-empty', message: 'empty line not sent' });
    return;
  }
  if (isTapeMarker(code)) {
    add(lineNo, { severity: 'change', rule: 'dropped-tape-marker', message: '"%" tape marker not sent' });
    return;
  }
  return parseWords(code, lineNo, add);
}

function parseWords(code: string, lineNo: number, add: AddFinding): ParsedLine | undefined {
  const first = code.charAt(0);
  if (FIRST_CHARACTER_REJECTS.has(first)) {
    add(lineNo, { severity: 'block', rule: 'first-character', message: controllerLineMessage(code) });
    return;
  }
  const realtime = /[!~%]/.exec(code);
  if (realtime !== null) {
    add(lineNo, { severity: 'block', rule: 'realtime-character', message: `"${realtime[0]}" is a realtime command byte and is never sent inside job data` });
    return;
  }
  if (/[^\x20-\x7e\t]/.test(code)) {
    add(lineNo, { severity: 'block', rule: 'non-ascii', message: 'the line contains a byte outside printable ASCII' });
    return;
  }
  const lexed = lexLine(code);
  if (lexed.kind === 'invalidCharacter') {
    add(lineNo, { severity: 'block', rule: 'invalid-character', message: `"${lexed.char}" is not valid in G-code here` });
    return;
  }
  if (lexed.kind === 'malformed') {
    add(lineNo, { severity: 'block', rule: 'malformed', message: `malformed line: ${lexed.detail}` });
    return;
  }
  const nWords = lexed.words.filter((w) => w.letter === 'N');
  const words = lexed.words.filter((w) => w.letter !== 'N');
  if (words.length === 0) {
    add(lineNo, { severity: 'change', rule: 'dropped-empty', message: 'a line with only a line number is not sent' });
    return;
  }
  if (nWords.length > 0) add(lineNo, { severity: 'change', rule: 'n-word-stripped', message: 'line number replaced by the host line number' });
  return { lineNo, code, words, nWords };
}

/**
 * Presentation only (the finding's level and rule are unchanged): an unsupported G or M code that was
 * written with spaces inside its number (`G92 064`), which TinyG reads as one number (`G92064`) because
 * it ignores spaces. Says so in plain words; this is usually a line the post-processor broke.
 */
export function spacedCode(f: Finding, code: string, words: readonly Word[], lineNo: number): Finding {
  if (f.rule !== 'unsupported-code') return f;
  for (const w of words) {
    if (w.letter !== 'G' && w.letter !== 'M') continue;
    const written = code.slice(w.start, w.end);
    if (!/[0-9][ \t]+[0-9.]/.test(written)) continue;
    const joined = `${w.letter}${w.text}`;
    const canonical = canonicalCode(w);
    if (!f.message.startsWith(`${joined} `) && (canonical === undefined || !f.message.startsWith(`${canonical} `))) continue;
    const shown = written.replace(/[ \t]+/g, ' ').toUpperCase();
    return { ...f, message: `'${shown}' reads as ${canonical ?? joined} because TinyG ignores spaces, and that isn't a valid command. This looks like a broken line from the post-processor. Check the file around line ${String(lineNo)}.` };
  }
  return f;
}
