import { CLOUD_ASSET_DIR, SERIAL_ASSET_DIR } from '../../../../apps/web/build/chunks.ts';

export { CLOUD_ASSET_DIR, SERIAL_ASSET_DIR };

/** The static-assets headers file, at the dist root only (Cloudflare reads no other). */
export const HEADERS_FILE = '_headers';

/** Files the scan reads as text. */
export const TEXT_EXTENSIONS: readonly string[] = ['.html', '.js', '.mjs', '.css', '.svg', '.json', '.webmanifest', '.txt', '.xml'];

/**
 * Binary formats the bundle may ship (fonts and images, P0-04/P0-05). They
 * cannot carry script, and the CSP serves them from 'self' only.
 */
export const BINARY_EXTENSIONS: readonly string[] = ['.woff2', '.png', '.ico', '.webp', '.avif', '.jpg', '.jpeg', '.gif'];

export function extension(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot).toLowerCase();
}

export function clip(text: string): string {
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

/** True when the file is a cloud-client chunk, by its location in dist. */
export function isCloudAsset(path: string): boolean {
  return path.startsWith(CLOUD_ASSET_DIR) && extension(path) === '.js';
}

/** True when the file is the Web Serial transport's chunk, by its location in dist (apps/web/build/chunks.ts). */
export function isSerialAsset(path: string): boolean {
  return path.startsWith(SERIAL_ASSET_DIR) && extension(path) === '.js';
}

export function isScriptExtension(ext: string): boolean {
  return ext === '.js' || ext === '.mjs';
}
