/** Where the coordinate list opens. The button is taller than the text line around it, so the list goes by the button. */
import { afterEach, expect, it, vi } from 'vitest';
import { placeList } from '../src/workspace/views/run/SystemPicker.tsx';

afterEach(() => vi.unstubAllGlobals());

function placed(top: number, bottom: number): Record<string, string> {
  vi.stubGlobal('innerHeight', 800);
  const list = {
    style: {} as Record<string, string>, offsetHeight: 160,
    closest: () => ({ getBoundingClientRect: () => ({ top: 126, bottom: 786 }) }),
  };
  placeList(list as unknown as HTMLElement, { getBoundingClientRect: () => ({ top, bottom, left: 1000 }) } as HTMLElement);
  return list.style;
}

it('opens below the whole button when the room above is short', () => {
  expect(placed(289, 313)).toEqual({ top: '313px', left: '1000px' });
  expect(placed(150, 174)).toEqual({ top: '174px', left: '1000px' });
});

it('opens above the whole button when it fits there', () => {
  expect(placed(500, 524)).toEqual({ top: '340px', left: '1000px' });
});
