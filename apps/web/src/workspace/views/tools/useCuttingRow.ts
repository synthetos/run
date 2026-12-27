import { useLayoutEffect, useState } from 'preact/hooks';
import type { Tool, ToolCuttingData } from '@synthetos/library';
import { cuttingDraft, cuttingUnit, readCuttingDraft, type CuttingDraft } from '../../tools/cuttingData.ts';
import { parseLength, type ToolUnit } from '../../tools/units.ts';
import { canConvertSpeed, fromRpmFeed, toRpmFeed } from '../../tools/cuttingSpeed.ts';

function withSpeed(draft: CuttingDraft, converted: NonNullable<ReturnType<typeof fromRpmFeed>>): CuttingDraft {
  return {
    ...draft,
    raw: {
      ...draft.raw,
      vc: String(converted.vc / (draft.unit === 'in' ? 0.3048 : 1)),
      fz: String(converted.fz / (draft.unit === 'in' ? 25.4 : 1)),
    },
    invalid: draft.invalid?.filter((k) => k !== 'vc' && k !== 'fz') ?? [],
  };
}

function validateSpeed(rpm: number | null, feed: number | null, converted: ReturnType<typeof fromRpmFeed>) {
  const speedErrors: Record<string, string> = {};
  if (rpm === null || !Number.isInteger(rpm) || rpm <= 0) speedErrors['rpm'] = 'Enter a positive whole number for RPM.';
  if (feed === null || feed <= 0) speedErrors['feed'] = 'Enter a positive, finite feed rate.';
  if (converted === null && Object.keys(speedErrors).length === 0)
    speedErrors['feed'] = 'These values cannot be converted. Check the speed and feed.';
  return speedErrors;
}

export function useCuttingRow(row: ToolCuttingData | null, tool: Tool, unit: ToolUnit) {
  const [draft, setDraft] = useState(() => cuttingDraft(row, unit));
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  useLayoutEffect(() => setDraft((d) => cuttingUnit(d, unit)), [unit]);
  const [rpmMode, setSpeedMode] = useState(false);
  const speedMode = rpmMode && canConvertSpeed(tool);
  const [speed, setSpeed] = useState({ rpm: '', feed: '', unit, feedInvalid: false });
  useLayoutEffect(
    () =>
      setSpeed((s) => {
        const mm = parseLength(s.feed, s.unit);
        return s.unit === unit
          ? s
          : { ...s, unit, feedInvalid: s.feedInvalid || mm === null, feed: mm === null ? s.feed : String(mm / (unit === 'in' ? 25.4 : 1)) };
      }),
    [unit],
  );
  const rpm = parseLength(speed.rpm, 'mm');
  const feed = speed.feedInvalid ? null : parseLength(speed.feed, speed.unit);
  const converted = rpm === null || feed === null ? null : fromRpmFeed(tool, rpm, feed);
  const active = speedMode && converted !== null ? withSpeed(draft, converted) : draft;
  const checked = readCuttingDraft(active, tool);
  const speedErrors: Record<string, string> = speedMode ? validateSpeed(rpm, feed, converted) : {};
  const result = { row: Object.keys(speedErrors).length === 0 ? checked.row : null, errors: { ...checked.errors, ...speedErrors } };
  const changeMode = (next: boolean): void => {
    if (next === speedMode) return;
    if (next) {
      const row = readCuttingDraft(draft, tool).row;
      const derived = row === null ? null : toRpmFeed(tool, row.vc, row.fz);
      const rpm = derived === null ? '' : String(Math.round(derived.rpm));
      setSpeed({ rpm, feed: derived === null ? '' : String(derived.feed / (unit === 'in' ? 25.4 : 1)), unit, feedInvalid: false });
    } else if (converted !== null) setDraft(active);
    setSpeedMode(next);
  };
  const touch = (key: string): void => setTouched((t) => new Set([...t, key]));
  return { draft, setDraft, touched, touch, speedMode, speed, setSpeed, result, changeMode };
}
