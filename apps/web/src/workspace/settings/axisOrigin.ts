interface Activation {
  previous: number | null;
  motors: Set<string>;
}

// A replaced draft (discard, reload, restore) never inherits automatic edits.
export const automatic = new WeakMap<Readonly<Record<string,number>>, Map<string, Activation>>();

// An edit in a different Board tab keeps the origins of untouched settings.
// A direct choice owns its value even if it coincides with an automatic one.
export function carryOrigins(from:Readonly<Record<string,number>>,to:Readonly<Record<string,number>>,keys:readonly string[]) {
  const old=automatic.get(from);
  if (!old) return;
  const kept=new Map(old);
  for (const key of keys) kept.delete(key);
  if (kept.size) automatic.set(to,kept);
}
