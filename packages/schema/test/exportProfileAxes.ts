import { PROFILE_AXIS_RULES } from '../src/profileAxes.ts';

// Library must not import the firmware graph. Export only the shape its
// strict, offline account reader needs. Regenerate from the repository root:
// node packages/schema/test/exportProfileAxes.ts > packages/library/src/profileAxes.json
export const profileShape = () => Object.fromEntries(
  Object.entries(PROFILE_AXIS_RULES).map(([id, { controllable, required }]) => [id, { controllable, required }]),
);
if (import.meta.main) process.stdout.write(JSON.stringify(profileShape(), null, 2) + '\n');
