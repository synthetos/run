/** T0: a file that names no tool, and where the tool in the spindle can answer for it. Pure. Display only. */
import { NO_TOOL, type ToolChanges } from '@synthetos/gcode';

/** T0 is how some CAM programs (CamBam) say that the file names no tool. It is never a tool of the Library. */
export const UNNAMED_TOOL = 0;

/**
 * The file's tool changes with T0 kept only where the tool in the spindle can answer for it: no other tool was named
 * before, and nothing was cut before the first change. Any later T0 names no tool, like an M6 with no T, so its tool
 * stays not known. A file with T0 at every operation keeps its one answer.
 */
export function unnamedChanges(changes: ToolChanges): ToolChanges {
  let answers = !(changes.firstCut > 0 && changes.firstCut < (changes.lines[0] ?? 0));
  const tools = changes.tools.map((t) => {
    answers &&= t === UNNAMED_TOOL;
    return t === UNNAMED_TOOL && !answers ? NO_TOOL : t;
  });
  return { ...changes, tools };
}
