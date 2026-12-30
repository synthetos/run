/** Millimetres as the confirmations write them: at most three decimals, no trailing zeros. */
export function mm(v: number): string {
  return String(Math.round(v * 1000) / 1000);
}

export function noContactBody(travel: number | null): string {
  return `${descent(travel)} and the board reported no contact. Check the lead and clip, and look at the tool: if the lead came off it may have pressed into the plate or the work. Clear the alarm, then raise Z.`;
}

function descent(travel: number | null): string {
  return travel === null ? 'Z went down' : `Z went down ${mm(travel)} mm`;
}
