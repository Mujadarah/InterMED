import 'fake-indexeddb/auto';
import type {
  PublishedBundleDescriptor,
  PublishedBundleLoader,
  PublishedDatasetManifest,
  PublishedDatasetReader,
} from '@intermed/domain';
import {
  deserializeCatalogue,
  sealCatalogue,
  serializeCatalogue,
} from '@intermed/domain';
import { createMemoryEventBus, type DatasetEventBus } from './events';
import { createMarkerWriterLock, type DatasetWriterLock } from './locks';
import { LocalDatasetDatabase } from './schema';
import {
  buildSyntheticCatalogueBundle,
  signSyntheticManifest,
  SYNTHETIC_DATASET,
  SYNTHETIC_TRUSTED_PUBLISHER_KEYS,
  type SyntheticBundle,
  type SyntheticBundleOptions,
} from './synthetic-bundle';
import {
  createLocalDatasetStore,
  type LocalDatasetStoreOptions,
} from './store';
import { decodeBundleBytes, sha256TransportChecksum } from './validate';

/**
 * Shared helpers for the local-store test suites. Every case gets its own
 * database name and its own fake clock, so ordering and shared state cannot
 * make a result ambiguous.
 */

let sequence = 0;

/**
 * Unique database name for one test case. The random suffix matters: Vitest
 * runs several test files in one worker thread, where they share the same
 * in-memory IndexedDB and the same millisecond on the clock.
 */
export function uniqueName(prefix = 'intermed-test'): string {
  sequence += 1;
  return `${prefix}-${Date.now()}-${sequence}-${crypto.randomUUID()}`;
}

export interface TestClock {
  readonly now: () => number;
  tick(ms: number): void;
}

/** Deterministic clock; retention and TTL behaviour can be advanced on demand. */
export function testClock(
  startMs = Date.parse('2026-06-01T00:00:00Z'),
): TestClock {
  let current = startMs;
  return {
    now: () => current,
    tick: (ms: number) => {
      current += ms;
    },
  };
}

/** One synthetic bundle. Product names carry the label to tell generations apart. */
export async function bundle(
  label: string,
  options: Partial<SyntheticBundleOptions> = {},
): Promise<SyntheticBundle> {
  return buildSyntheticCatalogueBundle({ label, ...options });
}

/** A store with its own database name; extra options are passed through. */
export function testStore(
  options: Partial<LocalDatasetStoreOptions> = {},
): ReturnType<typeof createLocalDatasetStore> {
  return createLocalDatasetStore({
    name: uniqueName(),
    dataset: SYNTHETIC_DATASET,
    events: createMemoryEventBus(),
    // Node exposes a process-wide Web Locks manager; force the per-database
    // marker lock so concurrent test files cannot see each other's writers.
    lockStrategy: 'marker',
    trustedPublisherKeys: SYNTHETIC_TRUSTED_PUBLISHER_KEYS,
    ...options,
  });
}

/** A shared in-memory event bus, standing in for BroadcastChannel between tabs. */
export function sharedBus(): DatasetEventBus {
  return createMemoryEventBus();
}

/** A direct connection to one test database, for row-level assertions. */
export async function testDatabase(
  name: string,
): Promise<LocalDatasetDatabase> {
  const db = new LocalDatasetDatabase(name);
  await db.open();
  return db;
}

export interface TestMarkerLock {
  /** The fallback writer lock under test. */
  readonly lock: DatasetWriterLock;
  /** The connection the lock claims its marker on. */
  readonly db: LocalDatasetDatabase;
  /**
   * Run the pending lease renewal. Never calling it models a stalled tab whose
   * heartbeat stopped while its work continues.
   */
  beat(): Promise<void>;
}

/**
 * A fallback marker writer lock on its own connection, with the lease
 * heartbeat under test control and a pinned TTL, so lease expiry is simulated
 * with the injected clock instead of wall time.
 */
export async function testMarkerLock(
  name: string,
  now: () => number,
  options: { readonly ttlMs?: number } = {},
): Promise<TestMarkerLock> {
  const db = await testDatabase(name);
  let beat: (() => void | Promise<void>) | null = null;
  const lock = createMarkerWriterLock(db, {
    now,
    ttlMs: options.ttlMs ?? 60_000,
    owner: `test-tab-${crypto.randomUUID()}`,
    schedule: (callback) => {
      beat = callback;
      return () => {
        beat = null;
      };
    },
  });
  return {
    lock,
    db,
    beat: async () => {
      if (beat) await beat();
    },
  };
}

/**
 * A bundle that is internally inconsistent: joins point at ingredients that are
 * no longer in the snapshot. Re-sealed and re-checksummed, so only the domain
 * integrity check can reject it.
 */
export async function integrityBrokenBundle(
  bundleToBreak: SyntheticBundle,
): Promise<{
  readonly manifest: PublishedDatasetManifest;
  readonly text: string;
}> {
  const decoded = deserializeCatalogue(bundleToBreak.text);
  if (!decoded.ok) throw new Error('The synthetic bundle did not deserialize');
  const sealed = sealCatalogue({
    ...decoded.snapshot,
    activeIngredients: [],
  });
  const text = serializeCatalogue(sealed);
  const version = sealed.datasetVersions[0];
  if (!version) throw new Error('The synthetic bundle has no dataset version');
  const unsigned = {
    ...bundleToBreak.manifest,
    checksum: await sha256TransportChecksum(new TextEncoder().encode(text)),
    recordCounts: Object.fromEntries(Object.entries(version.recordCounts)),
  };
  return {
    manifest: {
      ...unsigned,
      signature: await signSyntheticManifest(unsigned),
    },
    text,
  };
}

/**
 * A bundle whose embedded dataset version disagrees with its manifest while
 * everything else still validates: the version fields are rewritten and the
 * bundle re-sealed and re-checksummed.
 */
export async function versionMismatchBundle(
  source: SyntheticBundle,
  fields: {
    readonly schemaVersion?: string;
    readonly minimumClientVersion?: string;
  },
): Promise<{
  readonly manifest: PublishedDatasetManifest;
  readonly text: string;
}> {
  const decoded = deserializeCatalogue(source.text);
  if (!decoded.ok) throw new Error('The synthetic bundle did not deserialize');
  const [first, ...rest] = decoded.snapshot.datasetVersions;
  if (!first) throw new Error('The synthetic bundle has no dataset version');
  const sealed = sealCatalogue({
    ...decoded.snapshot,
    datasetVersions: [{ ...first, ...fields }, ...rest],
  });
  const text = serializeCatalogue(sealed);
  const unsigned = {
    ...source.manifest,
    checksum: await sha256TransportChecksum(new TextEncoder().encode(text)),
  };
  return {
    manifest: {
      ...unsigned,
      signature: await signSyntheticManifest(unsigned),
    },
    text,
  };
}

/**
 * Published source fake serving exactly one synthetic bundle. The loader acts
 * like a concrete `PublishedBundleLoader`: it holds raw bundle bytes and hands
 * them through the strict `decodeBundleBytes` boundary, reporting
 * `unavailable` (`invalid-response`) when they are not valid UTF-8 instead of
 * a lossy replacement.
 */
export function fakePublishedSource(
  syntheticBundle: SyntheticBundle,
  options: {
    readonly descriptor?: PublishedBundleDescriptor;
    readonly manifest?: PublishedDatasetManifest;
    readonly text?: string;
    /** Raw bundle bytes to serve; they replace `text` and go through the strict decode boundary. */
    readonly bytes?: Uint8Array;
    readonly manifestStatus?: 'available' | 'absent' | 'unavailable';
  } = {},
): {
  readonly reader: PublishedDatasetReader;
  readonly loader: PublishedBundleLoader;
} {
  const manifest = options.manifest ?? syntheticBundle.manifest;
  const descriptor = options.descriptor ?? syntheticBundle.descriptor;
  const text = options.text ?? syntheticBundle.text;
  const bytes = options.bytes ?? new TextEncoder().encode(text);
  return {
    reader: {
      getManifest: async () => {
        if (options.manifestStatus === 'absent')
          return { status: 'absent', reason: 'not-published' };
        if (options.manifestStatus === 'unavailable')
          return { status: 'unavailable', reason: 'transport-error' };
        return { status: 'available', value: manifest };
      },
      getBundleDescriptor: async (datasetVersionId) =>
        datasetVersionId === descriptor.datasetVersionId
          ? { status: 'available', value: descriptor }
          : { status: 'absent', reason: 'not-found' },
    },
    loader: {
      loadBundle: async () => {
        const decoded = decodeBundleBytes(bytes);
        return decoded === null
          ? { status: 'unavailable', reason: 'invalid-response' }
          : { status: 'available', text: decoded };
      },
    },
  };
}
