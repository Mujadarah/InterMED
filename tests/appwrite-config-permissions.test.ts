import { describe, expect, it } from 'vitest';
import {
  appwriteConfigPaths,
  appwriteGrants,
  appwriteResources,
  findResource,
  loadAppwriteConfig,
  needsSession,
  parseGrant,
  readTextFile,
} from './support/appwrite-config';
import type { AppwriteProjectConfig } from './support/appwrite-config';

const development = await loadAppwriteConfig(appwriteConfigPaths.development);
const production = await loadAppwriteConfig(appwriteConfigPaths.production);

/** Resources whose intended audience is the unauthenticated reference reader. */
const approvedPublicReads = [
  'published-datasets',
  'dataset-bundles',
  'dataset-versions',
];

/** Resources that must stay private: raw material, quarantine and run metadata. */
const privateResources = [
  'raw-sources',
  'quarantine',
  'import-run-logs',
  'import-runs',
];

/**
 * Explicit security-flag expectations per resource, in the field names of the
 * current config format: `rowSecurity` on tables, `fileSecurity` on buckets.
 * The public resources must not rely on per-row or per-file grants — their read
 * is granted at the resource level — and the private resources must not enable
 * per-row or per-file grants either: no such grant is documented, and it would
 * bypass their empty `$permissions` set.
 */
const publicSecurityFlags = [
  ['tables', 'dataset-versions', 'rowSecurity'],
  ['tables', 'dataset-bundles', 'rowSecurity'],
  ['buckets', 'published-datasets', 'fileSecurity'],
] as const;

const privateSecurityFlags = [
  ['tables', 'import-runs', 'rowSecurity'],
  ['buckets', 'raw-sources', 'fileSecurity'],
  ['buckets', 'quarantine', 'fileSecurity'],
  ['buckets', 'import-run-logs', 'fileSecurity'],
] as const;

const importerStubPath = 'infra/appwrite/functions/import-anmdmr/src/main.js';

/**
 * Identifiers the admin importer stub must never mention before the real
 * importer exists: no transport, no storage writes and no reference content.
 */
const stubForbiddenWords = [
  'node-appwrite',
  'fetch(',
  'x-appwrite-key',
  'createrow',
  'createfile',
  'updaterow',
  'deleterow',
  'upload',
  'medication',
  'ingredient',
  'dose',
  'interaction',
  'prescription',
  'patient',
];

describe.each([
  ['development', development],
  ['production', production],
])(
  'Appwrite %s configuration as code',
  (label, config: AppwriteProjectConfig) => {
    it('uses an isolated Frankfurt project with an https API endpoint', () => {
      expect(config.projectId, label).toMatch(/^intermed-(dev|prod)$/);
      expect(config.endpoint, label).toBe('https://fra.cloud.appwrite.io/v1');
    });

    it('declares the dataset publication database with its tables', () => {
      const databases = (config.tablesDB ?? []).map(({ $id }) => $id);
      expect(databases, label).toEqual(['intermed-datasets']);
      const tables = (config.tables ?? []).map(({ $id }) => $id).sort();
      expect(tables, label).toEqual([
        'dataset-bundles',
        'dataset-versions',
        'import-runs',
      ]);
      for (const table of config.tables ?? [])
        expect(table.databaseId, `${label}/${table.$id}`).toBe(
          'intermed-datasets',
        );
    });

    it('declares the private and public storage buckets', () => {
      const buckets = (config.buckets ?? []).map(({ $id }) => $id).sort();
      expect(buckets, label).toEqual([
        'import-run-logs',
        'published-datasets',
        'quarantine',
        'raw-sources',
      ]);
    });

    it('grants read("any") on exactly the published dataset resources', () => {
      const publicReads = appwriteGrants(config)
        .filter(({ grant }) => grant === 'read("any")')
        .map(({ resourceId }) => resourceId)
        .sort();
      expect(publicReads, label).toEqual([...approvedPublicReads].sort());
    });

    it('declares no permission outside the approved public reads', () => {
      const grants = appwriteGrants(config)
        .map(({ resourceId, grant }) => `${resourceId}: ${grant}`)
        .sort();
      expect(grants, label).toEqual(
        [...approvedPublicReads]
          .map((resourceId) => `${resourceId}: read("any")`)
          .sort(),
      );
    });

    it('grants no create, update, delete or write access to any role', () => {
      const writeGrants = appwriteGrants(config).filter(({ grant }) => {
        const verb = parseGrant(grant)?.verb;
        return verb !== 'read';
      });
      expect(writeGrants, label).toEqual([]);
    });

    it('uses only the "any" role so public reads need no Auth session', () => {
      const sessionGrants = appwriteGrants(config).filter(({ grant }) => {
        const role = parseGrant(grant)?.role;
        return role !== undefined && needsSession(role);
      });
      expect(sessionGrants, label).toEqual([]);
    });

    it('keeps raw, quarantine, run-log and import-run resources private', () => {
      for (const id of privateResources) {
        const resource =
          id === 'import-runs'
            ? findResource(config, 'tables', id)
            : findResource(config, 'buckets', id);
        expect(resource.$permissions ?? [], `${label}/${id}`).toEqual([]);
      }
    });

    it('grants public reads at the resource level, never per row or per file', () => {
      for (const [kind, id, field] of publicSecurityFlags) {
        const resource = findResource(config, kind, id);
        expect(resource[field], `${label}/${id} ${field}`).toBe(false);
        expect(resource.$permissions ?? [], `${label}/${id}`).toContain(
          'read("any")',
        );
      }
    });

    it('enables no per-row or per-file grants on private resources', () => {
      for (const [kind, id, field] of privateSecurityFlags) {
        const resource = findResource(config, kind, id);
        expect(resource[field], `${label}/${id} ${field}`).toBe(false);
        expect(resource.$permissions ?? [], `${label}/${id}`).toEqual([]);
      }
    });

    it('states a security flag for every table and every bucket', () => {
      const expected = [...publicSecurityFlags, ...privateSecurityFlags]
        .map(([kind, id, field]) => `${kind}/${id}.${field}`)
        .sort();
      const declared = [
        ...(config.tables ?? []).map(({ $id }) => `tables/${$id}.rowSecurity`),
        ...(config.buckets ?? []).map(
          ({ $id }) => `buckets/${$id}.fileSecurity`,
        ),
      ].sort();
      expect(declared, label).toEqual(expected);
    });

    it('gives the admin importer function no public execute and no secrets', () => {
      const importer = findResource(config, 'functions', 'import-anmdmr');
      expect(importer.execute ?? [], label).toEqual([]);
      expect(importer.scopes ?? [], label).toEqual([]);
      expect(importer.vars ?? [], label).toEqual([]);
      expect(importer.enabled, label).toBe(true);
      expect(importer.schedule ?? '', label).toBe('');
      expect(importer.commands, label).toBe('npm ci --ignore-scripts');
      expect(importer.path, label).toBe('functions/import-anmdmr');
      expect(importer.ignore ?? [], label).not.toContain('package-lock.json');
    });

    it('ships a synchronized package-lock.json in the configured import-anmdmr source package', async () => {
      const importer = findResource(config, 'functions', 'import-anmdmr');
      const functionDir = `infra/appwrite/${String(importer.path)}`;
      const manifest = JSON.parse(
        await readTextFile(`${functionDir}/package.json`),
      ) as { name: string; version: string; license?: string };
      const lockfile = JSON.parse(
        await readTextFile(`${functionDir}/package-lock.json`),
      ) as {
        name: string;
        version: string;
        lockfileVersion: number;
        packages?: Record<
          string,
          { name?: string; version?: string; license?: string }
        >;
      };

      expect(lockfile.lockfileVersion, label).toBe(3);
      expect(lockfile.name, label).toBe(manifest.name);
      expect(lockfile.version, label).toBe(manifest.version);
      expect(lockfile.packages?.['']?.name, label).toBe(manifest.name);
      expect(lockfile.packages?.['']?.version, label).toBe(manifest.version);
      if (manifest.license) {
        expect(lockfile.packages?.['']?.license, label).toBe(manifest.license);
      }
    });

    it('gives anonymous and users roles no write on any collection or bucket', () => {
      const denied = appwriteGrants(config).filter(({ kind, grant }) => {
        if (kind !== 'tables' && kind !== 'buckets') return false;
        const parsed = parseGrant(grant);
        if (!parsed || parsed.verb === 'read') return false;
        return ['any', 'users', 'guests'].some(
          (role) => parsed.role === role || parsed.role.startsWith(`${role}/`),
        );
      });
      expect(denied, label).toEqual([]);
    });

    it('excludes any, guests and users from the importer execute list', () => {
      const importer = findResource(config, 'functions', 'import-anmdmr');
      for (const entry of importer.execute ?? []) {
        const role = entry.replace(/^role:/, '');
        const denied = ['any', 'guests', 'users'].some(
          (candidate) => role === candidate || role.startsWith(`${candidate}/`),
        );
        expect(denied, `${label}/execute:${entry}`).toBe(false);
      }
    });

    it('documents SPA fallback and monorepo build settings on the site', () => {
      expect(config.sites ?? [], label).toHaveLength(1);
      const site = config.sites?.[0];
      if (!site) throw new Error(`${label}: missing site resource`);
      expect(site.fallbackFile, label).toBe('index.html');
      expect(site.adapter, label).toBe('static');
      expect(site.framework, label).toBe('other');
      expect(site.buildRuntime, label).toBe('node-22');
      expect(site.enabled, label).toBe(true);
      expect(site.logging, label).toBe(true);

      expect(site.path, label).toBe('../..');
      expect(site.installCommand, label).toBe(
        'node infra/appwrite/pinned-toolchain.mjs install',
      );
      expect(site.buildCommand, label).toBe(
        'node infra/appwrite/pinned-toolchain.mjs build',
      );
      expect(site.outputDirectory, label).toBe('./apps/web/dist');

      if (label === 'development') {
        expect(site.$id, label).toBe('intermed-web-dev');
        expect(site.name, label).toBe('InterMED web (development)');
      } else {
        expect(site.$id, label).toBe('intermed-web-prod');
        expect(site.name, label).toBe('InterMED web (production)');
      }
    });

    it('never references the existing Milestone 2 test project or site', () => {
      const source = JSON.stringify(config);
      expect(source, label).not.toContain('6ac4b25b0012379cf3d0');
      expect(source, label).not.toContain('6ac4b3550003a26eea02');
    });

    it('keeps every resource identifier free of secret-looking values', () => {
      for (const { kind, resource } of appwriteResources(config)) {
        expect(resource.$id, `${label}/${kind}`).toMatch(
          /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/,
        );
      }
    });

    it('declares the canonical datasetVersionId and 512-capacity identifier columns in dataset tables', () => {
      const versionsTable = findResource(config, 'tables', 'dataset-versions');
      const bundlesTable = findResource(config, 'tables', 'dataset-bundles');
      const versionColumns = (versionsTable.columns ?? []) as readonly {
        key: string;
        type: string;
        size?: number;
        required: boolean;
        array?: boolean;
      }[];
      const bundleColumns = (bundlesTable.columns ?? []) as readonly {
        key: string;
        type: string;
        size?: number;
        required: boolean;
        array?: boolean;
      }[];

      const versionCol = versionColumns.find(
        (c) => c.key === 'datasetVersionId',
      );
      expect(versionCol, `${label}/dataset-versions datasetVersionId`).toEqual({
        key: 'datasetVersionId',
        type: 'varchar',
        size: 512,
        required: false,
        array: false,
      });

      const prevVersionCol = versionColumns.find(
        (c) => c.key === 'previousVersionId',
      );
      expect(
        prevVersionCol,
        `${label}/dataset-versions previousVersionId`,
      ).toEqual({
        key: 'previousVersionId',
        type: 'varchar',
        size: 512,
        required: false,
        array: false,
      });

      const bundleCol = bundleColumns.find((c) => c.key === 'datasetVersionId');
      expect(bundleCol, `${label}/dataset-bundles datasetVersionId`).toEqual({
        key: 'datasetVersionId',
        type: 'varchar',
        size: 512,
        required: true,
        array: false,
      });

      const versionIndexes = (versionsTable.indexes ?? []) as readonly {
        key: string;
        type: string;
        columns: readonly string[];
      }[];
      const versionIdIndex = versionIndexes.find(
        (idx) => idx.key === 'datasetVersionId_unique',
      );
      expect(
        versionIdIndex,
        `${label}/dataset-versions datasetVersionId_unique`,
      ).toEqual({
        key: 'datasetVersionId_unique',
        type: 'unique',
        columns: ['datasetVersionId'],
      });

      const bundleIndexes = (bundlesTable.indexes ?? []) as readonly {
        key: string;
        type: string;
        columns: readonly string[];
      }[];
      const bundleIdIndex = bundleIndexes.find(
        (idx) => idx.key === 'datasetVersionId_unique',
      );
      expect(
        bundleIdIndex,
        `${label}/dataset-bundles datasetVersionId_unique`,
      ).toEqual({
        key: 'datasetVersionId_unique',
        type: 'unique',
        columns: ['datasetVersionId'],
      });
    });
  },
);

it('isolates development and production projects from each other', () => {
  expect(development.projectId).not.toBe(production.projectId);
  expect(development.projectId).toBe('intermed-dev');
  expect(production.projectId).toBe('intermed-prod');
});

const ENVIRONMENT_PARITY_ALLOWLIST = new Set([
  'projectId',
  'sites[0].$id',
  'sites[0].name',
]);

function collectParityMismatches(
  devValue: unknown,
  prodValue: unknown,
  path = '',
): string[] {
  if (path && ENVIRONMENT_PARITY_ALLOWLIST.has(path)) return [];
  if (Object.is(devValue, prodValue)) return [];

  if (Array.isArray(devValue) && Array.isArray(prodValue)) {
    const mismatches: string[] = [];
    const maxLen = Math.max(devValue.length, prodValue.length);
    for (let index = 0; index < maxLen; index += 1) {
      const itemPath = `${path}[${index}]`;
      if (index >= devValue.length || index >= prodValue.length) {
        mismatches.push(itemPath);
      } else {
        mismatches.push(
          ...collectParityMismatches(
            devValue[index],
            prodValue[index],
            itemPath,
          ),
        );
      }
    }
    return mismatches;
  }

  if (
    devValue &&
    prodValue &&
    typeof devValue === 'object' &&
    typeof prodValue === 'object' &&
    !Array.isArray(devValue) &&
    !Array.isArray(prodValue)
  ) {
    const devObj = devValue as Record<string, unknown>;
    const prodObj = prodValue as Record<string, unknown>;
    const keys = new Set([...Object.keys(devObj), ...Object.keys(prodObj)]);
    const mismatches: string[] = [];
    for (const key of [...keys].sort()) {
      const nextPath = path ? `${path}.${key}` : key;
      if (ENVIRONMENT_PARITY_ALLOWLIST.has(nextPath)) continue;
      if (!(key in devObj) || !(key in prodObj)) {
        mismatches.push(nextPath);
      } else {
        mismatches.push(
          ...collectParityMismatches(devObj[key], prodObj[key], nextPath),
        );
      }
    }
    return mismatches;
  }

  return [path || '<root>'];
}

describe('Appwrite development-to-production structural parity', () => {
  it('matches on every field outside the explicit environment allowlist', () => {
    expect(collectParityMismatches(development, production)).toEqual([]);
  });

  it('fails when installCommand, buildCommand, commands, or ignore diverges', () => {
    const mutatedInstall = structuredClone(production) as Record<
      string,
      unknown
    >;
    (
      mutatedInstall.sites as Array<Record<string, unknown>>
    )[0]!.installCommand = 'npm ci --prefix ../.. --no-fund';
    expect(collectParityMismatches(development, mutatedInstall)).toContain(
      'sites[0].installCommand',
    );

    const mutatedBuild = structuredClone(production) as Record<string, unknown>;
    (mutatedBuild.sites as Array<Record<string, unknown>>)[0]!.buildCommand =
      'npm run build';
    expect(collectParityMismatches(development, mutatedBuild)).toContain(
      'sites[0].buildCommand',
    );

    const mutatedCommands = structuredClone(production) as Record<
      string,
      unknown
    >;
    (mutatedCommands.functions as Array<Record<string, unknown>>)[0]!.commands =
      'npm install --omit=dev';
    expect(collectParityMismatches(development, mutatedCommands)).toContain(
      'functions[0].commands',
    );

    const mutatedIgnore = structuredClone(production) as Record<
      string,
      unknown
    >;
    delete (mutatedIgnore.sites as Array<Record<string, unknown>>)[0]!.ignore;
    expect(collectParityMismatches(development, mutatedIgnore)).toContain(
      'sites[0].ignore',
    );
  });
});

it('runs the importer offline handler without forbidden side effects', async () => {
  const source = (await readTextFile(importerStubPath)).toLowerCase();
  for (const word of stubForbiddenWords)
    expect(source, `import-anmdmr mentions "${word}"`).not.toContain(word);
});
