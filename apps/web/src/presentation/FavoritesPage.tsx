import { medicationPath } from './medication-path';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router';
import type { DatasetStateSource } from '@intermed/domain';
import type {
  FavoriteListItem,
  PreferencesService,
} from '../application/preferences';
import { ConfirmationDialog } from './ConfirmationDialog';
import { useRouteHeadingFocus } from './route-focus';

function FavoriteRow({
  favorite,
  onRemove,
}: {
  readonly favorite: FavoriteListItem;
  readonly onRemove: (
    favorite: FavoriteListItem,
    button: HTMLButtonElement,
  ) => void;
}) {
  const { status, lastKnownDisplayName: name } = favorite;
  return (
    <li className="favorite-entry">
      <div className="favorite-entry-copy">
        {status === 'available' ? (
          <Link to={medicationPath(favorite.productId)} tabIndex={0}>
            {name}
          </Link>
        ) : (
          <span className="favorite-name">{name}</span>
        )}
        {status === 'available' && (
          <p>Listed in this dataset. Authorization is not verified here.</p>
        )}
        {status === 'removed' && (
          <>
            <p>No longer in the active dataset.</p>
            <p>
              {favorite.removedAt
                ? `Removed on ${favorite.removedAt.slice(0, 10)}.`
                : 'Removal date unavailable.'}
            </p>
          </>
        )}
        {status === 'not-checkable' && <p>Status: Not checkable.</p>}
        {(status === 'unresolved' || status === 'not-checkable') && (
          <p>Could not be checked against the active dataset.</p>
        )}
      </div>
      <button
        className="favorite-remove"
        type="button"
        aria-label={`Remove ${name} from favorites`}
        onClick={(event) => onRemove(favorite, event.currentTarget)}
      >
        Remove
      </button>
    </li>
  );
}

type FavoritesLoad =
  | {
      readonly generationId: string | null;
      readonly status: 'ready';
      readonly entries: readonly FavoriteListItem[];
    }
  | {
      readonly generationId: string | null;
      readonly status: 'error';
    };

/** Local-only list of stable-id favorites with explicit reconciliation status. */
export function FavoritesPage({
  dataset,
  preferences,
}: {
  readonly dataset: DatasetStateSource;
  readonly preferences: PreferencesService;
}) {
  const state = useSyncExternalStore(dataset.subscribe, dataset.getState);
  useRouteHeadingFocus();
  const generation = 'generation' in state ? state.generation : null;
  const generationId = generation?.generationId ?? null;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const fallbackFocusRef = useRef<HTMLElement | null>(null);
  const [view, setView] = useState<{
    readonly load: FavoritesLoad | null;
    readonly status: string;
  }>({ load: null, status: '' });
  const [removing, setRemoving] = useState<FavoriteListItem | null>(null);
  const [actionError, setActionError] = useState('');
  const currentLoad =
    view.load?.generationId === generationId ? view.load : null;
  const favorites =
    currentLoad?.status === 'ready' ? currentLoad.entries : null;

  useEffect(() => {
    let current = true;
    void preferences.listFavorites().then(
      (entries) => {
        if (current) {
          setView((previous) => ({
            ...previous,
            load: { generationId, status: 'ready', entries },
          }));
        }
      },
      () => {
        if (current) {
          setView((previous) => ({
            ...previous,
            load: { generationId, status: 'error' },
          }));
        }
      },
    );
    return () => {
      current = false;
    };
  }, [generationId, preferences]);

  function startRemove(favorite: FavoriteListItem, button: HTMLButtonElement) {
    const row = button.parentElement;
    fallbackFocusRef.current =
      (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector(
        'button',
      ) ?? headingRef.current;
    setRemoving(favorite);
  }

  async function confirmRemove(favorite: FavoriteListItem) {
    setActionError('');
    setView((previous) => ({ ...previous, status: '' }));
    try {
      await preferences.removeFavorite(favorite.productId);
      const latest = dataset.getState();
      const activeGenerationId =
        'generation' in latest
          ? (latest.generation?.generationId ?? null)
          : null;
      setView((previous) => {
        const previousLoad = previous.load;
        if (previousLoad?.status !== 'ready') {
          return {
            ...previous,
            status: `Removed ${favorite.lastKnownDisplayName} from favorites.`,
          };
        }
        const nextEntries = previousLoad.entries.filter(
          (item) => item.productId !== favorite.productId,
        );
        const isEmpty =
          nextEntries.length === 0 &&
          previousLoad.generationId === activeGenerationId;
        return {
          load: { ...previousLoad, entries: nextEntries },
          status: `Removed ${favorite.lastKnownDisplayName} from favorites.${isEmpty ? ' No favorites remaining.' : ''}`,
        };
      });
      setRemoving(null);
    } catch {
      setView((previous) => ({ ...previous, status: '' }));
      setRemoving(null);
      setActionError(
        'Favorite could not be removed. Your previous state is unchanged.',
      );
    }
  }

  return (
    <section className="favorites-page" aria-labelledby="favorites-title">
      <h1 id="favorites-title" ref={headingRef} tabIndex={-1}>
        Favorites
      </h1>
      <p className="lead">Saved in this browser using stable product IDs.</p>
      {!generation && (
        <p className="detail-note" role="status">
          No active dataset is available. Favorites are not checkable.
        </p>
      )}
      <p className="preferences-status" role="status" aria-live="polite">
        {view.status}
      </p>
      {actionError && <p role="alert">{actionError}</p>}
      {currentLoad === null && <p role="status">Reading local favorites.</p>}
      {currentLoad?.status === 'error' && (
        <p role="alert">Favorites could not be read from this browser.</p>
      )}
      {favorites?.length === 0 && (
        <div className="favorite-empty-state">
          <p>No favorites yet.</p>
          <Link to="/search" tabIndex={0}>
            Search local medications
          </Link>
        </div>
      )}
      {favorites && favorites.length > 0 && (
        <ul className="favorites-list" aria-label="Saved favorites">
          {favorites.map((favorite) => (
            <FavoriteRow
              key={favorite.productId}
              favorite={favorite}
              onRemove={startRemove}
            />
          ))}
        </ul>
      )}
      {removing && (
        <ConfirmationDialog
          title="Remove favorite?"
          message={`Remove ${removing.lastKnownDisplayName} from this browser's favorites?`}
          confirmLabel="Remove favorite"
          fallbackFocusRef={fallbackFocusRef}
          onCancel={() => setRemoving(null)}
          onConfirm={() => confirmRemove(removing)}
        />
      )}
    </section>
  );
}
