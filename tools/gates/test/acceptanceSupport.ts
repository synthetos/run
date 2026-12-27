import { afterEach, expect } from 'vitest';
import { type GateResult, ScratchRepo } from './scratch.ts';

export const TIMEOUT = 120_000;
let scratch: ScratchRepo | undefined;

export function fresh(): ScratchRepo {
  scratch = ScratchRepo.create();
  return scratch;
}

afterEach(() => {
  scratch?.dispose();
  scratch = undefined;
});

export function expectFailure(result: GateResult, rule: string): void {
  expect(result.status, result.output).not.toBe(0);
  expect(result.status, result.output).not.toBeNull();
  expect(result.output).toContain(rule);
}

export function expectPass(result: GateResult): void {
  expect(result.status, result.output).toBe(0);
}
