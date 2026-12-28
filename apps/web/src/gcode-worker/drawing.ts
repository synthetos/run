import { parseOutline, OutlineError, type ParsedOutline } from '../workspace/outline.ts';
import { svgPaths, svgGrid, type SegmentList, type SvgOptions } from '@synthetos/gcode-view';

export interface TopView { list: SegmentList; options: SvgOptions }
export function topView({ list, options }: TopView) {
  return { p: svgPaths(list, options), grid: svgGrid(list, options) };
}

type PathRequest = { type: 'topView'; input: TopView };
type OutlineRequest = { type: 'outline'; file: Blob; name: string };
export type DrawingRequest = PathRequest | OutlineRequest;
export type DrawingResult = ReturnType<typeof topView>;
export type OutlineReply = { parsed: ParsedOutline } | { error: string | null };

export function draw(request: PathRequest): Promise<DrawingResult>;
export function draw(request: OutlineRequest): Promise<OutlineReply>;
export function draw(request: DrawingRequest): Promise<DrawingResult | OutlineReply>;
export async function draw(request: DrawingRequest): Promise<DrawingResult | OutlineReply> {
  if (request.type === 'topView') return topView(request.input);
  try {
    return { parsed: parseOutline(request.name, await request.file.text()) };
  } catch (error) {
    return { error: error instanceof OutlineError ? error.message : null };
  }
}
