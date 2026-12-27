import { h, type ComponentChild } from 'preact';
import { w41 } from '@synthetos/safety';
import { parseJumpLine } from './gcodeList.ts';
import { ROW_HEIGHT, type useLineWindow } from './useLineWindow.ts';

export function lineTools(tools: ReturnType<typeof useLineWindow>['tools']): ComponentChild {
  const { count, jump, setJump, jumpError, setJumpError, dispatch, height, scrollTo, follow, breakpoints, queued } = tools;
  return h(
    'div',
    { class: 'gcode-tools' },
    h(
      'form',
      {
        class: 'gcode-jump',
        onSubmit: (e: Event) => {
          e.preventDefault();
          const line = parseJumpLine(jump, count);
          setJumpError(line === null);
          if (line === null) return;
          dispatch({ kind: 'manual-scroll' });
          scrollTo(Math.max(0, (line - 1) * ROW_HEIGHT - Math.floor(height / 3)), true);
        },
      },
      h('label', { class: 'sr-only', for: 'gcode-jump-line' }, `Go to line, 1 to ${count.toLocaleString('en-US')}`),
      h('input', {
        id: 'gcode-jump-line',
        type: 'text',
        inputMode: 'numeric',
        autoComplete: 'off',
        placeholder: 'Go to line',
        value: jump,
        'aria-invalid': jumpError ? 'true' : undefined,
        'data-gcode': 'jump',
        onInput: (e: Event) => {
          setJump((e.currentTarget as HTMLInputElement).value);
          setJumpError(false);
        },
      }),
    ),
    h(
      'button',
      { type: 'button', class: 'toggle gcode-follow', 'aria-pressed': follow.follow ? 'true' : 'false', 'data-gcode': 'follow', title: 'Keep the line the controller reports executing in view', onClick: () => { dispatch({ kind: 'toggle' }); } },
      'Follow',
    ),
    breakpoints.length === 0
      ? h('span', { class: 'gcode-bp-note', title: 'A job stops before a breakpoint, with the queue drained.' }, 'Click the margin to add a breakpoint.')
      : h('span', { class: 'gcode-bp-note', 'data-gcode': 'breakpoints' }, h('span', { class: 'bp-dot', 'aria-hidden': 'true' }), `${String(breakpoints.length)} breakpoint${breakpoints.length === 1 ? '' : 's'}`),
    queued.length === 0 ? null : h('span', { class: 'gcode-bp-note warn', role: 'status', 'data-safety': 'W41' }, queued.map((line) => w41({ line })).join(' ')),
  );
}
