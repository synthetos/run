/** The job sanitiser (ROADMAP P0-10, SAFETY §4.7). */
export { sanitizeJob, sanitizeSteps, CEILING_SECONDS, DEFAULT_K } from './sanitize.ts';
export { AXES, AXIS_MODE_DISABLED, AXIS_MODE_INHIBITED, AXIS_MODE_RADIUS, AXIS_MODE_STANDARD, LINE_TERMINATOR, WCS_CODES } from './types.ts';
export type {
  Axis,
  AxisMode,
  AxisValues,
  EndState,
  LinearAxis,
  LineMotion,
  LineOrigin,
  MotionModel,
  OffsetsAtChange,
  ZeroLost,
  ZeroSetByFile,
  ReportEntry,
  RotaryAxis,
  RotaryAxisConfig,
  SanitizeOptions,
  SanitizeReport,
  SanitizeResult,
  LineExtent,
  SanitizeRule,
  SentLine,
  Severity,
  SplitRecord,
  StartState,
  ToolChange,
  UsedZeros,
  Wcs,
} from './types.ts';
// The firmware arc model, shared with the gcode interpreter so the preview draws the arc the sanitiser checked (T-S1).
export { PLANES, modelArc } from './geometry.ts';
export type { ArcInput, ArcModel, ArcModelResult, Plane, WordEnd } from './geometry.ts';
export { placesAfter, placesBefore, wordEnd, type PlacedWord, type WordPlaces } from './wordPlaces.ts';
export { spindleStartSpeed } from './jobPlan.ts';
export { firstToolSteps, type FirstTool } from './firstTool.ts';
export { namesG92 } from './namesG92.ts';
