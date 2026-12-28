/** Translate settings at simulated bootloader boundaries. */
import '../marker.ts';
import type { EepromImage } from './settings.ts';
import { XB_EEPROM_BYTES } from './xbootMemory.ts';

/** The settings image as raw EEPROM bytes (what xboot's EEPROM read returns): JSON, then 0xFF. */
export function syncEepromBytes(image: EepromImage, bytes: Uint8Array): void {
  const text = new TextEncoder().encode(JSON.stringify(image));
  bytes.fill(0xff);
  bytes.set(text.subarray(0, XB_EEPROM_BYTES), 0);
}

/** Back from the bootloader: an erased EEPROM (all 0xFF, after `e`) is an empty image (defaults on boot). */
export function loadEepromBytes(image: EepromImage, bytes: Uint8Array): void {
  if (bytes.every((b) => b === 0xff)) {
    for (const k of Object.keys(image)) delete image[k];
  }
}
