import type { ComponentChild } from 'preact';
import type { ProbePlan } from '@synthetos/machine';
import { focusOnMount } from '../src/workspace/ui.ts';
import { all, one, type El } from './tree.ts';

export const button = (el: El, action: string): El => one(el, (e) => e.tag === 'button' && e.props['data-action'] === action, action);
export const buttons = (el: El, action: string): El[] => all(el, (e) => e.tag === 'button' && e.props['data-action'] === action);
export const click = (el: El): void => (el.props['onClick'] as () => void)();

/** Elements whose ref is `focusOnMount` (Preact keeps refs off the props), by tag and data-action. */
export function focused(node: ComponentChild): string[] {
  if (node === null || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap((c: ComponentChild) => focused(c));
  const v = node as unknown as { type: unknown; props: Record<string, unknown>; ref?: unknown };
  if (typeof v.type === 'function') return focused((v.type as (p: unknown) => ComponentChild)(v.props));
  const own = v.ref === focusOnMount ? [`${String(v.type)}${typeof v.props['data-action'] === 'string' ? `:${v.props['data-action']}` : ''}`] : [];
  return [...own, ...focused(v.props['children'] as ComponentChild)];
}

export const PLAN: ProbePlan = { thicknessMm: 12.7, depthMm: 5, feed: 25, stopMm: 0.017, zeroZ: 12.683, maxSeconds: 17 };
