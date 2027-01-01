import type { SettingValue } from '@synthetos/schema';

export type Values = Readonly<Record<string, SettingValue>>;

interface Place {
  readonly outputs?: readonly string[];
  readonly id: string;
  readonly name: string;
  /** Millimetres from the centre of the board. */
  readonly spot: readonly [number, number];
}

export interface Motor extends Place {
  readonly connector: string;
  readonly keys: { axis: string; power: string; travel?: string; angle?: string; micro?: string; direction?: string };
}

export interface Input extends Place {
  readonly key: string;
  readonly pin: string;
  readonly axis: string;
  readonly end: 'min' | 'max';
  readonly probe: boolean;
  readonly contact?: string;
}

export interface Axis {
  readonly name: string;
  readonly value: number;
  readonly turns: boolean;
  readonly keys: { mode: string; from: string; to: string; speed: string; radius?: string };
}

interface Spindle extends Place {
  readonly keys: Partial<Record<'on' | 'direction' | 'cwLow' | 'cwHigh' | 'ccwLow' | 'ccwHigh', string>>;
}

export interface Driver {
  readonly angles: readonly number[];
  readonly outsideAngles: readonly number[];
  readonly reference: number;
  readonly angleScale: number;
  readonly pulsesPerSecond: number;
  readonly limitSince: number;
}

export interface SetupBoard {
  readonly driver?: Driver;
  readonly shortNames: Readonly<Record<string, string>>;
  readonly shortValues: Readonly<Record<string, Readonly<Record<number, string>>>>;
  readonly id: string;
  readonly motors: readonly Motor[];
  readonly inputs: readonly Input[];
  readonly axes: readonly Axis[];
  readonly spindle?: Spindle;
  readonly coolant?: Place;
  readonly probeContact?: string;
  readonly power: { off: number; inUse: number };
  readonly modes: { off: number; homing: number; limit: number; both: number; probe: number };
  readonly axisModes: { off: number; normal: number; radius?: number };
}

export type Part =
  | { kind: 'motor'; item: Motor }
  | { kind: 'switch' | 'probe'; item: Input }
  | { kind: 'spindle'; item: Spindle }
  | { kind: 'coolant'; item: Place };
