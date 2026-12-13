import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  foldForMedicationSearch as fold,
  type LocalCatalogueStore,
  type MedicationProductDetail,
} from '@intermed/domain';
import type { ShellController } from '../application/shell';

async function readPilot(store: LocalCatalogueStore) {
  const reader = await store.openReader();
  if (!reader) return [];
  try {
    const ids = await reader.productIds();
    return (
      await Promise.all(ids.map((id) => reader.productDetail(id)))
    ).filter((row): row is MedicationProductDetail => row !== null);
  } finally {
    reader.release();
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
  const [rows, setRows] = useState<MedicationProductDetail[]>([]);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('Opening local catalogue…');
  const [query, setQuery] = useState('');
  useEffect(() => {
    let live = true;
    void readPilot(store)
      .then(
        (data) => {
          if (live) {
            setRows(data);
            setMessage(
              data.length ? '' : 'Choose a trusted InterMED pilot JSON file.',
            );
          }
        },
        () => {
          if (live) setMessage('Cannot read local storage.');
        },
      )
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [store]);
  async function load(file: File) {
    setBusy(true);
    setMessage('Checking file…');
    try {
      await importFile(file);
      setQuery('');
      setRows([]);
      try {
        setRows(await readPilot(store));
        setMessage('Imported on this device.');
      } catch {
        setMessage('Imported. Reopen to read the catalogue.');
      }
    } catch {
      setMessage('Import failed. Check the file and free space.');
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
          disabled={busy}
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
