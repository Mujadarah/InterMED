import { createHash } from 'node:crypto';

export const RCP_SECTION_45_EMA_QRD_TERM_ID = '200000029809';
export const SECTION_45 = '4.5';
export const MAX_EXCERPT_CHARACTERS = 4_000;

export function foldRomanian(value: string): string {
  let output = '';
  for (const char of value.normalize('NFC').toLowerCase()) {
    output +=
      {
        ă: 'a',
        â: 'a',
        î: 'i',
        ș: 's',
        ş: 's',
        ț: 't',
        ţ: 't',
      }[char] ?? char;
  }
  return output;
}

export function collapseWhitespace(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

export function isWordCharacter(char: string | undefined): boolean {
  return char !== undefined && /^[\p{L}\p{N}]$/u.test(char);
}

export function hashText(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export type CanonicalValue =
  | string
  | number
  | boolean
  | null
  | readonly CanonicalValue[]
  | { readonly [key: string]: CanonicalValue };

export function canonicalize(value: CanonicalValue): CanonicalValue {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalize(item as CanonicalValue));
  }
  if (value !== null && typeof value === 'object') {
    const result: Record<string, CanonicalValue> = {};
    for (const key of Object.keys(value).sort()) {
      const nested = (value as Record<string, CanonicalValue>)[key];
      if (nested !== undefined) result[key] = canonicalize(nested);
    }
    return result;
  }
  return value;
}

export function canonicalJson(value: CanonicalValue): string {
  return JSON.stringify(canonicalize(value));
}

export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
