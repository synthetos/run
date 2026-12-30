interface AxisReadout {
  readonly reading: boolean;
  readonly settings: Readonly<Record<string, unknown>>;
}

/** MachineInfo v1 reports standard linear axes from the current board read.
 * Zero means withhold MachineInfo and keep the phone on Waiting. */
export function pendantAxes(readout: AxisReadout | null): number {
  if (!readout || readout.reading) return 0;
  const { settings } = readout;
  return (settings['xam'] === 1 ? 1 : 0) |
    (settings['yam'] === 1 ? 2 : 0) |
    (settings['zam'] === 1 ? 4 : 0);
}

export function pendantPosition(axes: number, sample: { valid: number; x: number; y: number; z: number }) {
  const present = sample.valid & 1 ? axes : 0;
  return {
    x: present & 1 ? sample.x : 0,
    y: present & 2 ? sample.y : 0,
    z: present & 4 ? sample.z : 0,
  };
}
