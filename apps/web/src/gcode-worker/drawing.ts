import { svgPaths, svgGrid, type SegmentList, type SvgOptions } from '@synthetos/gcode-view';

export interface TopView { list: SegmentList; options: SvgOptions }
export function topView({ list, options }: TopView) {
  return { p: svgPaths(list, options), grid: svgGrid(list, options) };
}

export type DrawingRequest = { type: 'topView'; input: TopView };
export type DrawingResult = ReturnType<typeof topView>;

export async function draw(request: DrawingRequest): Promise<DrawingResult> {
  return topView(request.input);
}
