/** @jsxImportSource preact */
import { exampleName } from './tinygV8h.ts';

export function NoPicture({heading,detail,preview}: {heading: string; detail: string; preview?: () => void}) {
  return <div class="bp-empty">
    <h2>{heading}</h2><p>{detail}</p>
    {preview && <button class="small" type="button" data-action="board-example" onClick={preview}>Show the {exampleName}</button>}
  </div>;
}
