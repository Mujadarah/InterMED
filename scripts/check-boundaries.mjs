import { readFile, readdir } from 'node:fs/promises';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const browserGlobals = new Set([
  'window',
  'document',
  'navigator',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'IDBDatabase',
  'IDBTransaction',
  'IDBObjectStore',
  'IDBRequest',
  'caches',
  'CacheStorage',
  'Storage',
  'Window',
  'Document',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
]);

/**
 * `@intermed/local-store` holds the Dexie repositories and the update
 * pipeline. It may use browser storage globals, but only the application
 * composition roots and the test-only browser harness may construct it.
 */
const localStoreConsumers = [
  'apps/web/src/Bootstrap.tsx',
  'apps/web/src/bootstrap-services.ts',
  'apps/web/src/profiles/reference/ReferenceBootstrap.tsx',
  'apps/web/src/dev/',
  'packages/local-store/',
];

/**
 * Modules strictly confined to the internal `clinical-preview` profile.
 * Public `reference` modules must never import these modules or any calculator
 * or interaction exports from `@intermed/domain`.
 */
const clinicalPreviewOnlyPaths = [
  'apps/web/src/profiles/clinical-preview/',
  'apps/web/src/presentation/CalculatorsPage.tsx',
  'apps/web/src/presentation/App.tsx',
  'apps/web/src/presentation/DiagnosticsSection.tsx',
  'apps/web/src/application/diagnostic-formulas.ts',
  'apps/web/src/Bootstrap.tsx',
];

const testFilePattern = /\.test\.[cm]?[jt]sx?$/;

/**
 * Extract all named exports re-exported from `./calculators` or
 * `./interactions*` in `packages/domain/src/index.ts`.
 */
export function extractDomainClinicalExports(indexSource) {
  const names = new Set();
  const syntax = ts.createSourceFile(
    'packages/domain/src/index.ts',
    indexSource,
    ts.ScriptTarget.Latest,
    true,
  );
  for (const statement of syntax.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      const specifier = statement.moduleSpecifier.text;
      if (
        specifier === './calculators' ||
        specifier.startsWith('./calculators/') ||
        specifier === './interactions' ||
        specifier.startsWith('./interactions/')
      ) {
        const clause = statement.exportClause;
        if (clause && ts.isNamedExports(clause)) {
          for (const element of clause.elements) {
            names.add(element.name.text);
          }
        }
      }
    }
  }
  return names;
}

const domainIndexSource = await readFile(
  resolve(root, 'packages/domain/src/index.ts'),
  'utf8',
);
export const domainClinicalExports =
  extractDomainClinicalExports(domainIndexSource);

function isLocalStoreConsumer(path) {
  return localStoreConsumers.some(
    (allowed) => path === allowed || path.startsWith(allowed),
  );
}

function isClinicalPreviewOnly(path) {
  return clinicalPreviewOnlyPaths.some(
    (clinicalPath) =>
      path === clinicalPath ||
      path.startsWith(clinicalPath) ||
      path === clinicalPath.replace(/\.[cm]?[jt]sx?$/, ''),
  );
}

/**
 * Whether a source file belongs to the public `reference` web application
 * surface (every non-test module under `apps/web/src/` outside the explicit
 * `clinical-preview`-only modules).
 */
export function isReferenceWebModule(path) {
  const normalized = path.replaceAll('\\', '/');
  if (!normalized.startsWith('apps/web/src/')) return false;
  if (testFilePattern.test(normalized)) return false;
  if (isClinicalPreviewOnly(normalized)) return false;
  return true;
}

/**
 * Inspect source records with repository-relative paths for boundary violations.
 * Return diagnostics for private package imports, outward domain imports,
 * computed imports, restricted SDK/filesystem imports in importer code,
 * browser/network identifiers in domain or importer code, and any calculator
 * or interaction imports from public `reference` modules.
 */
export function inspectBoundary(
  files,
  clinicalExports = domainClinicalExports,
) {
  const violations = [];
  for (const { path, source } of files) {
    const normalized = path.replaceAll('\\', '/');
    const inDomain = normalized.startsWith('packages/domain/');
    const inImporter = normalized.startsWith('packages/importer/');
    const inReferenceWeb = isReferenceWebModule(normalized);
    const ownPackage = normalized.match(/^packages\/([^/]+)\//)?.[1];
    const syntax = ts.createSourceFile(
      path,
      source,
      ts.ScriptTarget.Latest,
      true,
    );
    const report = (message) => violations.push(`${path}: ${message}`);
    const checkImport = (specifier) => {
      if (
        specifier.startsWith('@intermed/') &&
        specifier.split('/').length !== 2
      ) {
        report(`use the public package export: ${specifier}`);
      }
      if (
        specifier === '@intermed/local-store' &&
        !isLocalStoreConsumer(normalized)
      )
        report(
          'local-store is reserved for the app composition root and the test-only harness',
        );
      if (specifier.startsWith('.')) {
        const target = relative(
          root,
          resolve(root, dirname(normalized), specifier),
        ).replaceAll('\\', '/');
        if (inDomain && !target.startsWith('packages/domain/src/'))
          report(`domain imports outward: ${specifier}`);
        const targetPackage = target.match(/^packages\/([^/]+)\//)?.[1];
        if (targetPackage && targetPackage !== ownPackage)
          report(`cross-package imports must use public exports: ${specifier}`);
        if (inReferenceWeb) {
          if (isClinicalPreviewOnly(target)) {
            report(
              `reference module must not import clinical-preview module: ${specifier}`,
            );
          }
          if (
            target.startsWith('packages/domain/src/calculators') ||
            target.startsWith('packages/domain/src/interactions')
          ) {
            report(
              `reference module must not import calculator or interaction domain code: ${specifier}`,
            );
          }
        }
      } else if (inDomain) {
        report(`domain must remain dependency-free: ${specifier}`);
      } else if (inImporter) {
        if (
          specifier === 'appwrite' ||
          specifier === 'node-appwrite' ||
          /^(?:node:)?fs(?:\/|$)/.test(specifier) ||
          specifier.includes('sdk')
        ) {
          report(`importer must not reach SDK/fetch/fs: ${specifier}`);
        }
      }
    };
    const checkReferenceDomainBindings = (node) => {
      if (!inReferenceWeb) return;
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text === '@intermed/domain'
      ) {
        const clause = node.importClause;
        if (!clause) return;
        const bindings = clause.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) {
          report(
            'reference module must not namespace-import @intermed/domain (use explicit reference exports)',
          );
          return;
        }
        if (bindings && ts.isNamedImports(bindings)) {
          for (const element of bindings.elements) {
            const imported = (element.propertyName ?? element.name).text;
            if (clinicalExports.has(imported)) {
              report(
                `reference module must not import calculator or interaction export from @intermed/domain: ${imported}`,
              );
            }
          }
        }
      }
      if (
        ts.isExportDeclaration(node) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text === '@intermed/domain'
      ) {
        const clause = node.exportClause;
        if (!clause) {
          report(
            'reference module must not star-re-export @intermed/domain (use explicit reference exports)',
          );
          return;
        }
        if (ts.isNamedExports(clause)) {
          for (const element of clause.elements) {
            const exported = (element.propertyName ?? element.name).text;
            if (clinicalExports.has(exported)) {
              report(
                `reference module must not re-export calculator or interaction symbol from @intermed/domain: ${exported}`,
              );
            }
          }
        }
      }
    };
    const visit = (node) => {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        checkImport(node.moduleSpecifier.text);
        checkReferenceDomainBindings(node);
      }
      if (
        ts.isImportTypeNode(node) &&
        ts.isLiteralTypeNode(node.argument) &&
        ts.isStringLiteral(node.argument.literal)
      ) {
        const specifier = node.argument.literal.text;
        checkImport(specifier);
        if (
          inReferenceWeb &&
          specifier === '@intermed/domain' &&
          node.qualifier &&
          ts.isIdentifier(node.qualifier) &&
          clinicalExports.has(node.qualifier.text)
        ) {
          report(
            `reference module must not import calculator or interaction export from @intermed/domain: ${node.qualifier.text}`,
          );
        }
      }
      if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) &&
            node.expression.text === 'require'))
      ) {
        const arg = node.arguments[0];
        if (arg && ts.isStringLiteral(arg)) checkImport(arg.text);
        else report('computed imports cannot be audited');
      }
      if (
        (inDomain || inImporter) &&
        ts.isIdentifier(node) &&
        browserGlobals.has(node.text)
      )
        report(`domain/importer uses browser/network identifier: ${node.text}`);
      ts.forEachChild(node, visit);
    };
    visit(syntax);
  }
  return violations;
}

/**
 * @param {string} directory
 * @returns {Promise<Array<{path: string, source: string}>>}
 */
export async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (['node_modules', 'dist', 'dist-clinical-preview'].includes(entry.name))
      continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await sourceFiles(path)));
    else if (/\.(?:[cm]?[jt]s|[jt]sx)$/.test(entry.name))
      files.push({
        path: relative(root, path),
        source: await readFile(path, 'utf8'),
      });
  }
  return files;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const files = [
    ...(await sourceFiles(resolve(root, 'apps'))),
    ...(await sourceFiles(resolve(root, 'packages'))),
  ];
  const violations = inspectBoundary(files);
  const manifest = JSON.parse(
    await readFile(resolve(root, 'packages/domain/package.json'), 'utf8'),
  );
  for (const field of [
    'dependencies',
    'peerDependencies',
    'optionalDependencies',
  ]) {
    if (Object.keys(manifest[field] ?? {}).length)
      violations.push(`domain ${field} must remain empty`);
  }
  if (violations.length) {
    console.error(violations.join('\n'));
    process.exitCode = 1;
  } else
    console.log(
      `Architecture boundaries passed (${files.length} source files; dependency-free domain; local-store confined to composition roots; reference modules isolated from calculators and interactions).`,
    );
}
