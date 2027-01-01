/**
 * The row under the picture (owner, 2026-12-31). At idle: Play, the line slider with its line, and the colour keys on
 * a second line inside the same row. While a job owns the machine the job's colour key takes the row. The row's height
 * never changes. While a Play session is on its notice takes the second line, whole and always in view (OD-25).
 */
import { h, type ComponentChild } from 'preact';
import type { PreviewResult } from '../gcode-worker/pipeline.ts';
import { sourcePosition } from './liveCarve.ts';
import { PlayControls, PlayNotice } from './PlayControls.tsx';
import { on, type PreviewViewActions, type PreviewViewState } from './PreviewView.tsx';
import { SceneKey, type SceneKeyProps } from './SceneKey.ts';
import type { PlayView } from './usePlay.ts';

export interface RowUnderPictureProps {
  readonly play: PlayView;
  readonly state: PreviewViewState;
  readonly result: PreviewResult | null;
  readonly actions: PreviewViewActions;
  /** The colour key's props, or null when there is no drawing to explain (a coarse file, an empty view). */
  readonly sceneKey: SceneKeyProps | null;
}

export function RowUnderPicture({ play, state, result, actions, sceneKey }: RowUnderPictureProps): ComponentChild {
  if (sceneKey?.planner === true) return h('div', { class: 'timeline has-key' }, h(SceneKey, sceneKey));
  return h(
    'div',
    { class: 'timeline', 'aria-label': 'Line scrubber' },
    h(PlayControls, { play }),
    h(
      'div',
      { class: 'timeline-body' },
      h(LineSlider, { state, result, actions }),
      h(PlayNotice, { play }),
      sceneKey === null ? null : h(SceneKey, { ...sceneKey, quiet: play.active }),
    ),
  );
}

function LineSlider({ state, result, actions }: Pick<RowUnderPictureProps, 'state' | 'result' | 'actions'>): ComponentChild {
  const line = result === null ? 0 : state.sourceLine ?? result.sourceLines[state.scrub - 1] ?? 0;
  return h(
    'div',
    { class: 'timeline-line' },
    h(
      'div',
      { class: 'track-wrap' },
      h('label', { class: 'sr-only', for: 'preview-scrub' }, 'Highlight lines up to'),
      h('input', {
        id: 'preview-scrub',
        type: 'range',
        min: 0,
        max: result?.fileLines ?? 0,
        step: 1,
        value: line,
        disabled: result === null,
        'data-preview': 'scrubber',
        'aria-valuetext': line === 0 ? 'no lines highlighted' : `highlighting up to file line ${String(line)}`,
        ...on('onInput', actions.onScrub, (f) => (e: Event) => {
          if (result === null) return;
          const { sent, sourceLine } = sourcePosition(result.sourceLines, (e.currentTarget as HTMLInputElement).valueAsNumber);
          f(sent, sourceLine);
        }),
      }),
    ),
    h('output', { class: 'time', for: 'preview-scrub', 'data-preview': 'scrub-line' }, line === 0 ? 'none' : `file line ${String(line)}`),
  );
}
