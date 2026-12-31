/** @jsxImportSource preact */
/** A drawn state mark. Decorative: the row beside it always says the state in words or in its label. */
export type MarkKind = 'ok' | 'warn' | 'stop' | 'info';

const PATHS: Readonly<Record<MarkKind, string>> = {
  ok: 'M3 8l3 3 7-7', warn: 'M8 3v6M8 12v.2', stop: 'M4 4l8 8M12 4L4 12', info: 'M8 7v6M8 4v.2',
};

export function Mark({ kind }: { readonly kind: MarkKind }) {
  return <span class="analyze-mark" data-mark={kind} aria-hidden="true">
    <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d={PATHS[kind]} />
    </svg>
  </span>;
}
