export type Box = readonly [x: number, y: number, width: number, height: number];

export interface Terminal {
  ref: string;
  name: string;
  x: number;
  y: number;
  hit: Box;
}

export interface Connector {
  id: string;
  label: string;
  above: boolean;
  motor?: number;
  coils?: readonly [string, string];
  vertical?: boolean;
  axisKey?: string;
  driver?: Box;
  pins: readonly Terminal[];
}

export interface BoardPicture {
  model: Model;
  id: string;
  label: string;
  fact: string;
  image: string;
  width: number;
  height: number;
  outline: Box;
  connectors: readonly Connector[];
  motorNote: string;
}

export interface Model {
  geometry: string;
  parts: string;
  pixelsPerMm: number;
  shift: [number, number, number];
  screwHeight: number;
  motorOffset: number;
}
