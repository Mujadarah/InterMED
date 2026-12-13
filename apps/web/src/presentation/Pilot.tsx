import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  foldForMedicationSearch as fold,
  type DatasetUpdateState,
  type LocalCatalogueStore,
  type MedicationProductDetail,
} from '@intermed/domain';
import type { ShellController } from '../application/shell';

async function readPilot(store: LocalCatalogueStore, generationId: string) {
  const reader = await store.openPinnedReader(generationId);
  if (!reader) return null;
  try {
    const ids = await reader.productIds();
    return (
      await Promise.all(ids.map((id) => reader.productDetail(id)))
    ).filter((row): row is MedicationProductDetail => row !== null);
  } finally {
    reader.release();
  }
}

function storageMessage(state: DatasetUpdateState): string {
  switch (state.status) {
    case 'storage-unavailable':
    case 'storage-restricted':
      return 'Local storage is blocked or unavailable. Allow storage in your browser and reopen the pilot.';
    case 'unsupported-schema':
      return 'This build cannot read the saved catalogue. Open a compatible pilot build.';
    case 'reload-required':
      return 'The local database changed in another tab. Reopen the pilot.';
    case 'evicted':
      return 'The saved catalogue is missing. Import your trusted pilot file again.';
    case 'storage-quota':
      return 'Local storage is full. Free space before importing again.';
    case 'never-downloaded':
      return 'Choose a trusted InterMED pilot JSON file.';
    case 'opening':
      return 'Opening local catalogue…';
    default:
      return '';
  }
}

export function Pilot({
  store,
  shell,
  importFile,
}: {
  store: LocalCatalogueStore;
  shell: ShellController;
  importFile: (file: File) => Promise<void>;
}) {
  const { availability } = useSyncExternalStore(
    shell.subscribe,
    shell.getSnapshot,
  );
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const generationId =
    'generation' in state ? state.generation?.generationId : undefined;
  const [read, setRead] = useState<{
    generationId: string;
    rows: MedicationProductDetail[] | null;
  }>();
  const [openFailed, setOpenFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    let live = true;
    void store.open().catch(() => {
      if (live) setOpenFailed(true);
    });
    return () => {
      live = false;
    };
  }, [store]);

  useEffect(() => {
    if (!generationId) return;
    let live = true;
    const finish = (rows: MedicationProductDetail[] | null) => {
      if (live) setRead({ generationId, rows });
    };
    void readPilot(store, generationId).then(finish, () => finish(null));
    return () => {
      live = false;
    };
  }, [generationId, store]);

  const current = read && read.generationId === generationId ? read : undefined;
  const rows = current?.rows ?? [];
  const blocked =
    openFailed ||
    [
      'storage-unavailable',
      'storage-restricted',
      'unsupported-schema',
      'reload-required',
    ].includes(state.status);
  const message =
    (openFailed ? 'Cannot read local storage. Reopen the pilot.' : '') ||
    (blocked || state.status === 'evicted' ? storageMessage(state) : '') ||
    (generationId && !current ? 'Opening local catalogue…' : '') ||
    (current?.rows === null
      ? 'Cannot read the saved catalogue. Reopen the pilot or import the trusted file again.'
      : '') ||
    notice ||
    storageMessage(state);
  async function load(file: File) {
    setBusy(true);
    setNotice('Checking file…');
    try {
      await importFile(file);
      setQuery('');
      setNotice('Imported on this device.');
    } catch {
      setNotice('Import failed. Check the file and free space.');
    } finally {
      setBusy(false);
    }
  }
  const matches = rows.filter(({ product, ingredients }) =>
    [
      product.commercialName,
      ...ingredients.map((i) => i.medicationIngredient.sourceIngredientText),
    ].some((name) => fold(name).includes(fold(query.trim()))),
  );
  return (
    <main
      className="shell"
      style={{ maxWidth: '42rem', overflowWrap: 'anywhere' }}
    >
      <p className="development-notice">
        Private pilot · Identity only · Not for clinical use
      </p>
      <h1>InterMED catalogue</h1>
      <p>
        No patient data. EU authorisation does not establish Romanian market
        availability.
      </p>
      <p>
        {availability === 'ready'
          ? 'Shell available offline'
          : 'Offline readiness unconfirmed'}
      </p>
      <label>
        Import from Files
        <input
          style={{ display: 'block', width: '100%', paddingBlock: '1rem' }}
          type="file"
          accept=".json,application/json"
          disabled={busy || blocked || state.status === 'opening'}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void load(file);
          }}
        />
      </label>
      <p role="status">{message}</p>
      {rows.length > 0 && (
        <>
          <p>
            {rows[0]?.generation.version} · {rows.length} products
          </p>
          <label>
            Brand or ingredient
            <input
              type="search"
              autoComplete="off"
              spellCheck={false}
              autoCorrect="off"
              style={{ width: '100%', fontSize: '1rem', padding: 12 }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {!matches.length && <p>No matches</p>}
          {matches.map(
            ({
              product: p,
              ingredients,
              dosageForm,
              dataSource,
              generation,
            }) => (
              <details
                key={generation.generationId + p.id}
                style={{
                  paddingBlock: 12,
                  borderBottom: '1px solid var(--border)',
                }}
              >
                <summary style={{ cursor: 'pointer', paddingBlock: 8 }}>
                  <strong>{p.commercialName}</strong> · {dataSource?.authority}{' '}
                  · {p.sourceProductId}
                </summary>
                <p>
                  Ingredient ·{' '}
                  {ingredients
                    .map((i) => i.medicationIngredient.sourceIngredientText)
                    .join(', ') || 'not provided'}
                  <br />
                  Strength ·{' '}
                  {p.strengthText.status === 'present'
                    ? p.strengthText.value
                    : 'not provided'}
                  <br />
                  Form · {dosageForm?.displayName ?? 'not provided'}
                </p>
                <p>
                  {dataSource?.name} · Snapshot{' '}
                  {generation.importedAt.slice(0, 10)}
                  <br />
                  {dataSource?.url}
                </p>
                {dataSource?.attributionRequirements.status === 'present' && (
                  <small>{dataSource.attributionRequirements.value}</small>
                )}
              </details>
            ),
          )}
        </>
      )}
    </main>
  );
}
