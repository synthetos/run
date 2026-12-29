/** This string goes straight into the QR encoder, never a navigation or DOM attribute. */
export function pendantLink(origin: string, bytes: Uint8Array): string {
  const fragment = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  return origin + '/p/#' + fragment;
}
