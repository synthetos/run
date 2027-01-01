import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { watchDrag } from './drag.ts';
import type { StageProps } from '../Stage.tsx';
import type { Kind } from './places.ts';

export function useFlatDrag(place: StageProps['place'], busy: StageProps['busy']) {
  const face = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<{ kind:Kind; over:string|undefined; left:number; top:number }>();
  const current = useRef(place);
  current.current = place;
  useLayoutEffect(() => {
    const grid = face.current!.closest('.bs-grid')!;
    return watchDrag(
      grid,
      (next, x, y, drop) => {
        const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-flat-place]');
        const id = hit?.dataset.flatKind === next && face.current?.contains(hit) ? hit.dataset.flatPlace : undefined;
        if (drop) {
          if (id) current.current(next, id);
        } else {
          const rect = grid.querySelector('.bs-stage')!.getBoundingClientRect();
          setHeld({kind:next, over:id, left:x-rect.left, top:y-rect.top});
        }
      },
      () => setHeld(undefined),
      busy,
    );
  }, []);
  return { face, held };
}
