/** RUN_PLAN §4: a G-code file is at most 50 MiB. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

export function sizeError(size: number): string | null {
  return size > MAX_FILE_BYTES ? `the file is ${String(size)} bytes; the limit is ${String(MAX_FILE_BYTES)}` : null;
}
