import { parseStableId } from '@intermed/domain';

const prefix = 'v1-';

function encodeProductId(productId: string): string {
  const bytes = new TextEncoder().encode(productId);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

/** Keep storage identity separate from the URL segment accepted by the host. */
export function medicationPath(productId: string): string {
  return `/medication/${prefix}${encodeProductId(productId)}`;
}

export function medicationIdFromPathSegment(segment: string): string {
  // React Router already decodes old percent-encoded segments when the shell
  // receives them (for example during offline navigation).
  if (!segment.startsWith(prefix)) return segment;
  const encoded = segment.slice(prefix.length);
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return '';
  try {
    const binary = atob(encoded.replaceAll('-', '+').replaceAll('_', '/'));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const id = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return encodeProductId(id) === encoded &&
      parseStableId('MedicationProduct', id).ok
      ? id
      : '';
  } catch {
    return '';
  }
}
