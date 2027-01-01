import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { watchDrag } from './drag.ts';
import type { StageProps } from '../Stage.tsx';
import type { Kind } from './places.ts';

export function useFlatDrag(place: StageProps['place'], busy: StageProps['busy']) {
  const face = useRef<HTMLDivElement>(null);
  const [kind, setKind] = useState<Kind>();
  const [over, setOver] = useState<string>();
  const current = useRef(place);
  current.current = place;
  useLayoutEffect(() => {
    const grid = face.current!.closest('.bs-grid')!;
    return watchDrag(
      grid,
      (next, x, y, drop) => {
        const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-flat-place]');
        const id = hit && face.current?.contains(hit) ? hit.dataset.flatPlace : undefined;
        if (drop) {
          if (id) current.current(next, id);
        } else {
          setKind(next);
          setOver(id);
        }
      },
      () => {
        setKind(undefined);
        setOver(undefined);
      },
      busy,
    );
  }, []);
  return { face, kind, over };
}
