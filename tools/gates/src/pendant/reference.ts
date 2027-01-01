import type { Layout, Schema } from './validate.ts';

function fields(row: Layout): string[] {
  const tail = row.fields.at(-1)?.type === 'tail';
  return [
    '### ' + row.id + ' · ' + row.name + ' · ' + row.class + ' / ' + row.stream +
      ' · ' + row.length + (tail ? ' + n' : '') + ' bytes',
    '',
    '| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |',
    '| ---: | --- | --- | --- | --- | --- | --- |',
    ...row.fields.map(f => {
      const range = f.type === 'u64' ? '0…18446744073709551615' : f.min + '…' + f.max;
      const mask = f.reserved ? '0x' + f.reserved.toString(16) : '—';
      return '| ' + [f.offset, f.name, f.type, f.unit, range, f.enum ?? '—', mask].join(' | ') + ' |';
    }),
    '',
  ];
}

export function reference(schema: Schema): string {
  const lines = [
    '# Run pendant wire v' + schema.version + ' records',
    '',
    'Generated from `tools/gates/src/pendant/schema.json`. Regenerate with `node tools/gates/src/pendant/gen.ts`.',
    '',
    'Each record starts with the version byte ' + schema.version + ' and one unsigned ID byte. Offsets include both bytes.',
    'Use little-endian integers. A u64 is two unsigned u32 limbs, low first. Signed values use two’s complement.',
    'Time is in ms or s. Distances use µm (um) and feed uses µm/min (umPerMin). Progress uses basis points.',
    'A bytes32 field contains exactly 32 octets. A tail has n bytes, counted by the preceding u16. UTF-8 must be valid',
    'without a leading BOM. Reject C0/C1 controls except in JobInfo, where checkState blanks the name instead.',
    'JobInfo also blanks path separators, U+200E/F, U+2028–202E and U+2066–2069. Never use it to target Stop.',
    'The ascii-sdp alphabet permits printable ASCII, CR and LF.',
    'Reject wrong versions, senders, lengths, unlisted IDs, unknown enum values, reserved bits and out-of-range fields.',
    'Record validation is separate from session authorization, sequencing and motion limits. Toolpath IDs remain reserved.',
    '',
    '## Field rules',
    '',
    '- StopKind requires negotiated feature bit 5 (32). Send it immediately before Status in the same report.',
    '  Match statusSeq even before the first move (Idle, jobRun 0). Kind 1 with tool 0 means a confirmed',
    '  program stop. Kind 2 carries the tool number for a confirmed tool change (0 = no number). Missing, unknown or mismatched',
    '  detail leaves Paused or Idle unchanged. Never reuse it for another report or infer permission to resume.',
    '- Stop target is zero for Pause and StopMotion, a positive gesture for JogRelease, otherwise jobRun or zero.',
    '- StopAck phase codes are identifiers. Late completion can change NotWritten (4) to Written (2).',
    '- Disarm names the Arm command. CmdQuery refers to an existing command ID space.',
    '- Status valid bits 0–8 cover (x, y, z, posAge, trust), feed, override, (jobRun, progress), gesture, outputs, homed, revision and probe.',
    '- Read trust only with valid bit 0 set. Otherwise the required zero does not mean Live.',
    '  Clear groups must contain only zeros. After unpacking, use the newest preceding MachineInfo by seq, including in this frame.',
    '  Missing info, machine mismatch or nonzero absent coordinates mean Waiting. Ignore that Status entirely and keep the session.',
    '- MachineInfo axes bits 3, 4, 5 are reserved for A, B, C, in that order; v1 senders set them to 0.',
    '- MachineInfo spindleControl bits 0–2 mean on/off, direction and speed. Nonzero requires a device and bit 0.',
    '  Coolant bits 0–2 mean flood, mist and air. Zero means none. Bit 7 alone means unknown.',
    '- Axis bits 0–2 mean X, Y, Z. Status links bits 0–1 mean direct, relay. Output bits 0–3 mean spindle CW, spindle CCW, flood, mist.',
    '- Grants caps bits 0–9 mean Watch, Pause, StopJob, OutputsOff, Hold, Step, Wheel, Zero, Override and Resume.',
    '- WheelStep codes 1–3 mean 0.01, 0.1 and 1 mm. Wheel counts wrap. Step wire range exceeds the grant limit of 10,000 µm.',
    '- Signal parts are zero based with part < parts. The PC offers and the pendant answers. End is empty.',
    '  A candidate occupies one part of at most 512 bytes without CR or LF. Reassembly limits are 4,096 bytes per description',
    '  and 20 candidates per direction per negotiation. The assembler checks totals across records.',
    '',
    '## Enumerations',
    '',
    '| Name | Code and meaning |',
    '| --- | --- |',
    ...Object.entries(schema.enums).map(([name, map]) =>
      '| ' + name + ' | ' + Object.entries(map).map(([label, value]) => value + ' ' + label).join(', ') + ' |'),
    '',
  ];
  for (const from of ['phone', 'pc']) {
    lines.push(from === 'phone' ? '## Pendant to PC' : '## PC to pendant', '');
    for (const row of schema.records) if (row.from === from) lines.push(...fields(row));
  }
  return lines.join('\n');
}
