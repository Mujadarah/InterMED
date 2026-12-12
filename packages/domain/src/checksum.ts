import type { MedicationCatalogueSnapshot } from './catalogue';
import type { DatasetRecordCounts } from './entities';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOmittedInJson(value: unknown): boolean {
  const kind = typeof value;
  return kind === 'undefined' || kind === 'function' || kind === 'symbol';
}

function isSimpleJsonString(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (
      code < 0x20 ||
      code === 0x22 ||
      code === 0x5c ||
      (code >= 0xd800 && code <= 0xdfff)
    )
      return false;
  }
  return true;
}

/**
 * 32-bit integer FNV-1a 64-bit streaming accumulator.
 * Uses `Math.imul` with 16-bit limb carry propagation to compute the exact
 * 64-bit product with prime `0x100000001b3` without `BigInt` allocations.
 */
class Fnv1a64 {
  private hi = 0xcbf29ce4;
  private lo = 0x84222325;

  updateCodePoint(point: number): void {
    const lo = (this.lo ^ point) >>> 0;
    const hi = this.hi;
    const lo0 = lo & 0xffff;
    const lo1 = lo >>> 16;
    const p0 = Math.imul(lo0, 0x1b3);
    const p1 = Math.imul(lo1, 0x1b3) + (p0 >>> 16);
    this.hi = (Math.imul(hi, 0x1b3) + (lo << 8) + (p1 >>> 16)) >>> 0;
    this.lo = ((p1 << 16) | (p0 & 0xffff)) >>> 0;
  }

  updateText(text: string): void {
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
        const next = text.charCodeAt(index + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          this.updateCodePoint(
            ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000,
          );
          index += 1;
          continue;
        }
      }
      this.updateCodePoint(code);
    }
  }

  updateJsonString(value: string): void {
    if (isSimpleJsonString(value)) {
      this.updateCodePoint(0x22);
      for (let index = 0; index < value.length; index += 1)
        this.updateCodePoint(value.charCodeAt(index));
      this.updateCodePoint(0x22);
      return;
    }
    this.updateText(JSON.stringify(value));
  }

  digest(): string {
    return (
      this.hi.toString(16).padStart(8, '0') +
      this.lo.toString(16).padStart(8, '0')
    );
  }
}

/**
 * Match the legacy JSON.stringify traversal: array-index keys come first in
 * numeric order, then ordinary keys in lexicographic order. The legacy copy
 * into an ordinary object never emitted a prototype assignment as an own key.
 */
function canonicalObjectKeys(value: Record<string, unknown>): string[] {
  const keys = Object.keys(value);
  let indexEnd = 0;
  while (indexEnd < keys.length) {
    const key = keys[indexEnd]!;
    const index = Number(key);
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= 0xffffffff ||
      String(index) !== key
    ) {
      break;
    }
    indexEnd += 1;
  }
  return keys.slice(0, indexEnd).concat(
    keys
      .slice(indexEnd)
      .filter((key) => key !== '__proto__')
      .sort(),
  );
}

function hashCanonicalValue(hasher: Fnv1a64, value: unknown): void {
  if (value === null || isOmittedInJson(value)) {
    hasher.updateText('null');
    return;
  }
  const kind = typeof value;
  if (kind === 'string') {
    hasher.updateJsonString(value as string);
    return;
  }
  if (kind === 'number') {
    hasher.updateText(Number.isFinite(value) ? String(value) : 'null');
    return;
  }
  if (kind === 'boolean') {
    hasher.updateText(value ? 'true' : 'false');
    return;
  }
  if (Array.isArray(value)) {
    hasher.updateCodePoint(0x5b); // [
    for (let index = 0; index < value.length; index += 1) {
      if (index > 0) hasher.updateCodePoint(0x2c); // ,
      hashCanonicalValue(hasher, value[index]);
    }
    hasher.updateCodePoint(0x5d); // ]
    return;
  }
  if (isRecord(value)) {
    hasher.updateCodePoint(0x7b); // {
    const keys = canonicalObjectKeys(value);
    let first = true;
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index]!;
      const entry = value[key];
      if (isOmittedInJson(entry)) continue;
      if (!first) hasher.updateCodePoint(0x2c); // ,
      first = false;
      hasher.updateJsonString(key);
      hasher.updateCodePoint(0x3a); // :
      hashCanonicalValue(hasher, entry);
    }
    hasher.updateCodePoint(0x7d); // }
    return;
  }
  // Matches JSON.stringify for any remaining values (e.g. throws on BigInt).
  hasher.updateText(JSON.stringify(value) ?? 'null');
}

function writeCanonicalValue(parts: string[], value: unknown): void {
  if (value === null || isOmittedInJson(value)) {
    parts.push('null');
    return;
  }
  const kind = typeof value;
  if (kind === 'string') {
    parts.push(JSON.stringify(value));
    return;
  }
  if (kind === 'number') {
    parts.push(Number.isFinite(value) ? String(value) : 'null');
    return;
  }
  if (kind === 'boolean') {
    parts.push(value ? 'true' : 'false');
    return;
  }
  if (Array.isArray(value)) {
    parts.push('[');
    for (let index = 0; index < value.length; index += 1) {
      if (index > 0) parts.push(',');
      writeCanonicalValue(parts, value[index]);
    }
    parts.push(']');
    return;
  }
  if (isRecord(value)) {
    parts.push('{');
    const keys = canonicalObjectKeys(value);
    let first = true;
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index]!;
      const entry = value[key];
      if (isOmittedInJson(entry)) continue;
      if (!first) parts.push(',');
      first = false;
      parts.push(JSON.stringify(key), ':');
      writeCanonicalValue(parts, entry);
    }
    parts.push('}');
    return;
  }
  parts.push(JSON.stringify(value) ?? 'null');
}

/** Stable JSON for fingerprints. Objects follow legacy key order and arrays keep their order. */
export function canonicalJson(value: unknown): string {
  const parts: string[] = [];
  writeCanonicalValue(parts, value);
  return parts.join('');
}

/**
 * Non-cryptographic FNV-1a 64-bit fingerprint.
 * It detects accidental snapshot edits in tests. It is not a security hash.
 */
export function fingerprint(text: string): string {
  const hasher = new Fnv1a64();
  hasher.updateText(text);
  return hasher.digest();
}

/** Fingerprint the snapshot with every dataset checksum blanked out. */
export function catalogueFingerprint(
  snapshot: MedicationCatalogueSnapshot,
): string {
  const versions = Array.isArray(snapshot?.datasetVersions)
    ? snapshot.datasetVersions
    : [];
  const cleared = {
    ...snapshot,
    datasetVersions: versions.map((version) =>
      isRecord(version) ? { ...version, checksum: '' } : version,
    ),
  };
  const hasher = new Fnv1a64();
  hashCanonicalValue(hasher, cleared);
  return hasher.digest();
}

function counts(snapshot: MedicationCatalogueSnapshot): DatasetRecordCounts {
  return {
    dataSources: snapshot.dataSources.length,
    datasetVersions: snapshot.datasetVersions.length,
    products: snapshot.products.length,
    activeIngredients: snapshot.activeIngredients.length,
    medicationIngredients: snapshot.medicationIngredients.length,
    atcCodes: snapshot.atcCodes.length,
    dosageForms: snapshot.dosageForms.length,
    manufacturers: snapshot.manufacturers.length,
    marketingAuthorizationHolders:
      snapshot.marketingAuthorizationHolders.length,
    regulatoryDocuments: snapshot.regulatoryDocuments.length,
  };
}

/** Fill record counts and the integrity checksum on the first dataset version. */
export function sealCatalogue(
  snapshot: MedicationCatalogueSnapshot,
): MedicationCatalogueSnapshot {
  try {
    const version = snapshot.datasetVersions[0];
    if (!version) return snapshot;
    const withCounts: MedicationCatalogueSnapshot = {
      ...snapshot,
      datasetVersions: snapshot.datasetVersions.map((item, index) =>
        index === 0
          ? { ...item, recordCounts: counts(snapshot), checksum: '' }
          : item,
      ),
    };
    const checksum = catalogueFingerprint(withCounts);
    return {
      ...withCounts,
      datasetVersions: withCounts.datasetVersions.map((item, index) =>
        index === 0 ? { ...item, checksum } : item,
      ),
    };
  } catch {
    return snapshot;
  }
}
