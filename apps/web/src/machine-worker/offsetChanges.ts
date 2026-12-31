/** Work offsets are evidence for the operator only. Never a settings write plan. */
type Values = Readonly<Record<string, number | string>>;
interface Change { offset: string; axis: string; before: number; now: number }

export function offsetChanges(baseline: Values, board: Values) {
  const changes: Change[] = [];
  let read = true;
  for (const offset of ['g54', 'g55', 'g56', 'g57', 'g58', 'g59']) {
    for (const axis of 'xyzabc') {
      const before = baseline[offset + axis];
      const now = board[offset + axis];
      if (typeof before !== 'number' || typeof now !== 'number' || !Number.isFinite(before) || !Number.isFinite(now)) {
        read = false;
        continue;
      }
      if (Math.round(before * 1000) !== Math.round(now * 1000)) {
        changes.push({ offset: offset.toUpperCase(), axis: axis.toUpperCase(), before, now });
      }
    }
  }
  return { read, changes };
}
