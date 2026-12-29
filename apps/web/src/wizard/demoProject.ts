/**
 * The demo project (spec §6.4, R13): a name plate, a 60 × 30 mm pocket 1.5 mm deep centred on a 180 × 120 × 6.35 mm
 * MDF stock, with "run" engraved 0.6 mm into the pocket floor from the wordmark's own geometry at half scale. One
 * tool, the catalog ¼" two-flute end mill. Work zero is the stock's front-left-top corner, like samples.ts. Unlike
 * the samples this is a tested program: the sanitizer and the analyze engine pass it in demoProject.test.ts.
 * Pure: generators and records only.
 */
import { builtinMaterial, type MachineProfile, type ProjectSetup, type Stock, type Tool } from '@synthetos/library';
import { DEMO_FILE_NAME, demoGcode, demoNumber as f } from './demoProgram.ts';
import { SEED_SETUP, type ToolEntry } from '../workspace/library.ts';

export const DEMO_NAME = 'Name plate';
export { DEMO_FILE_NAME, demoGcode } from './demoProgram.ts';

/** The catalog ¼" two-flute flat end mill, as a tool record (R9). */
export const DEMO_TOOL: Tool = Object.freeze({
  id: 'demo.quarter-2f', version: 1, name: '1/4" 2-flute end mill', type: 'flat',
  geometry: { diameter: 6.35, shank: 6.35, flutes: 2, fluteLength: 19, overallLength: 50, stickout: 25 },
  toolMaterial: 'carbide', coating: 'uncoated', manufacturer: 'Synthetos catalog', partNumber: 'CAT-2F-0250',
  description: 'Two-flute up-cut end mill for wood, MDF and plastics.', notes: '', purchase: [], cuttingData: [], life: { minutes: 0, byMaterial: [] }, tags: [], images: [],
}) as Tool;

export const DEMO_STOCK: Stock = Object.freeze({ ...SEED_SETUP.stock, shape: 'block', width: 180, depth: 120, thickness: 6.35 }) as Stock;

export function demoFile(number: number): File {
  return new File([demoGcode(number)], DEMO_FILE_NAME, { type: 'text/plain' });
}

/** The project's setup references: the machine when there is one, the stock with its snapshot, MDF, the tool. */
export function demoSetup(machine: MachineProfile | null, tool: ToolEntry, stock: Stock): ProjectSetup {
  const mdf = builtinMaterial('builtin.mdf');
  return {
    machine: machine === null ? null : { id: machine.id, name: machine.name },
    stock: { id: 'stock', name: `Block ${f(stock.width)} × ${f(stock.depth)} × ${f(stock.thickness)} mm` },
    stockSnapshot: stock,
    material: mdf === undefined ? null : { id: mdf.id, version: mdf.version, name: mdf.name },
    tools: [{ id: tool.tool.id, version: tool.tool.version, name: tool.tool.name, number: tool.number }],
  };
}
