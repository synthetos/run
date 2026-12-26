/**
 * The library adapter: tools, materials, machine profiles and the setup,
 * on `@synthetos/library` records (MACHINING_ASSISTANT §2, §3, §8). Views
 * import from here, never from storage or the seed directly.
 *
 * - Materials are the package's built-ins (every number a flagged
 *   placeholder) plus my own forks, kept as `LibraryFork` edits and resolved
 *   over their parent version.
 * - Tools are `Tool` records; every edit goes through `reviseRecord`, so a
 *   change the schema refuses is never stored.
 * - Purchase and datasheet links render only through `safeExternalLink`.
 * - Stock and fixture are the package's `Stock` and `Fixture`.
 *
 * Records persist through workspace/storage.ts (localStorage today, account
 * sync later).
 */
// The machine profile and bed types are the package's (`@synthetos/library` machine.ts), shared with the account store.
export {
  safeExternalLink,
  type AxisProfile, type BedSource, type HomeFrame, type MachineBed, type MachineProfile,
  type Fixture, type Material, type PurchaseLink, type Stock, type Tool,
} from '@synthetos/library';
export * from './libraryStores.ts';
export * from './materials.ts';
export * from './libraryTools.ts';
export * from './machineBeds.ts';
