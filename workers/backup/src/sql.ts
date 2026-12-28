/** Split SQL without breaking quoted newlines/semicolons or trigger BEGIN/CASE bodies.
 * Used by both the scheduled scratch restore and the protected CI restore path. */
export function splitSql(sql: string): string[] {
  const out: string[] = [];
  let start = 0, quote = '', depth = 0, trigger = false, word = '', prefix = '';
  const token = (): void => {
    if (!word) return;
    const upper = word.toUpperCase();
    prefix += `${upper} `;
    if (/^CREATE (?:TEMP(?:ORARY)? )?TRIGGER /.test(prefix)) trigger = true;
    if (trigger && (upper === 'BEGIN' || upper === 'CASE')) depth++;
    if (trigger && upper === 'END') depth--;
    word = '';
  };
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i]!;
    if (quote) {
      if (c === quote) {
        if (doubled(sql, i, quote)) i++;
        else quote = '';
      }
      continue;
    }
    const end = commentEnd(sql, i);
    if (end !== null) { token(); i = end; continue; }
    if (/[a-z0-9_]/i.test(c)) { word += c; continue; }
    token();
    if (opensQuote(c)) { quote = c === '[' ? ']' : c; continue; }
    if (c === ';' && depth === 0) {
      const statement = sql.slice(start, i).trim();
      if (statement) out.push(statement);
      start = i + 1; trigger = false; prefix = '';
    }
  }
  token();
  return finish(out, sql.slice(start), quote, depth);
}

function finish(out: string[], rest: string, quote: string, depth: number): string[] {
  if (quote || depth !== 0) throw new Error('Incomplete SQL statement');
  const tail = rest.trim();
  if (tail && !/^(?:--[^\n]*(?:\n|$)\s*)+$/.test(tail)) out.push(tail);
  if (!out.length) throw new Error('Empty SQL dump');
  return out;
}

function opensQuote(c: string): boolean {
  return c === "'" || c === '"' || c === '`' || c === '[';
}

function doubled(sql: string, i: number, quote: string): boolean {
  return quote !== ']' && sql[i + 1] === quote;
}

function commentEnd(sql: string, i: number): number | null {
  if (sql[i] === '-' && sql[i + 1] === '-') {
    const end = sql.indexOf('\n', i);
    return end < 0 ? sql.length : end;
  }
  if (sql[i] !== '/' || sql[i + 1] !== '*') return null;
  const end = sql.indexOf('*/', i + 2);
  if (end < 0) throw new Error('Unclosed SQL comment');
  return end + 1;
}
