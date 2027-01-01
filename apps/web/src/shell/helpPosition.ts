/**
 * The top of the phone's sheet: at the bottom of the screen, or above the button that opens it when it would lie over
 * that button. Otherwise the tap that opens it could press something in it.
 */
export function sheetTop(trigger: { top: number; bottom: number }, height: number, screen: number): number {
  const low = Math.max(8, screen - height - 16);
  const tap = 10; // the button can be pressed this far outside what is drawn
  const above = trigger.top - tap - 8 - height;
  return low < trigger.bottom + tap && above >= 8 ? above : low;
}

/** Viewport coordinates for top-layer help; no panel overflow can clip it. */
export function helpPosition(trigger: { left: number; right: number; top: number; bottom: number }, width: number, height: number, viewport: { width: number; height: number }, below: boolean, end: boolean): { left: number; top: number } {
  const gap = 8;
  const left = Math.max(gap, Math.min(end ? trigger.right - width : trigger.left, viewport.width - width - gap));
  const above = trigger.top - height - gap;
  const under = trigger.bottom + gap;
  const top = below ? (under + height <= viewport.height - gap ? under : above) : (above >= gap ? above : under);
  return { left, top: Math.max(gap, Math.min(top, viewport.height - height - gap)) };
}
