/** @jsxImportSource preact */
/** The three speed levels for one operation, from the built-in rules only (Advanced). */
import { useEffect, useState } from 'preact/hooks';
import { GuardedEngine, LEVELS, RulesEngine, type GuardedPlan } from '@synthetos/advisor';
import type { AdvisorRow } from '../../advisorModel.ts';
import { displaySpeeds } from './format.ts';
import { goodPlan } from './results.ts';

const LEVEL_TEXT: Readonly<Record<(typeof LEVELS)[number], string>> = { conservative: 'Conservative', balanced: 'Balanced', aggressive: 'Aggressive' };

export function CompareSpeeds({ row }: { readonly row: AdvisorRow }) {
  const [output, setOutput] = useState<{ row: AdvisorRow; value: GuardedPlan } | null>(null);
  useEffect(() => {
    let active = true;
    if (row.context !== null) void new GuardedEngine(new RulesEngine()).plan(row.context).then((value) => { if (active) setOutput({ row, value }); });
    return () => { active = false; };
  }, [row]);
  const plan = output?.row === row ? output.value : null;
  if (plan === null || plan.recommendations.length === 0) return null;
  return <table class="advisor-table analyze-table" data-advisor="table">
    {goodPlan(row)?.provenance.placeholder === false ? <caption class="fine">From the built-in rules. Check them against your tool maker’s data.</caption> : null}
    <thead><tr>{['Level', 'Feed (mm/min)', 'Spindle (rpm)', 'Dial'].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
    <tbody>{LEVELS.map((level) => {
      const value = plan.recommendations.find((r) => r.level === level);
      if (value === undefined || row.context === null) return null;
      const { feed, rpm } = displaySpeeds(value, row.context);
      return <tr key={level}><th scope="row">{LEVEL_TEXT[level]}</th><td>{feed}</td><td>{rpm}</td><td>{value.dialSetting ?? '—'}</td></tr>;
    })}</tbody>
  </table>;
}
