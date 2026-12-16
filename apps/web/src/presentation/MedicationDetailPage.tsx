import { atlasPilot } from './atlas-pilot';
import { medicationIdFromPathSegment } from './medication-path';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useSearchParams } from 'react-router';
import type {
  DatasetStateSource,
  FieldState,
  MedicationIngredient,
  MedicationProductDetail,
  MedicationProductId,
  RegulatoryDocument,
} from '@intermed/domain';
import type { MedicationDetailService } from '../application/medication-detail';
import type { PreferencesService } from '../application/preferences';
import { datasetAgeText } from './dataset-age';
import {
  useMedicationDetail,
  type MedicationDetailPageState,
} from './use-medication-detail';
import { useRouteHeadingFocus } from './route-focus';
import { formatDocumentTitle, useDocumentTitle } from './route-title';

const NOT_PROVIDED = atlasPilot
  ? 'Nespecificat în sursă'
  : 'Not provided by source';

interface FavoriteViewState {
  readonly productId: string;
  readonly status: 'ready' | 'error';
  readonly isFavorite: boolean | null;
  readonly busy: boolean;
  readonly error: string;
  readonly notice: string;
}

function sourceText(value: string): string {
  return value.trim() ? value : NOT_PROVIDED;
}

function fieldText(field: FieldState<string>): string {
  return field.status === 'present' ? sourceText(field.value) : NOT_PROVIDED;
}

function catalogueStatus(status: MedicationProductDetail['product']['status']) {
  switch (status) {
    case 'active':
      return 'Present in active dataset';
    case 'removed':
      return 'Removed from dataset';
    case 'unresolved':
      return 'Unresolved product record';
  }
}

function qualityNotes(ingredient: MedicationIngredient): readonly string[] {
  const notes: string[] = [];
  if (
    ingredient.strengthUnit.status === 'invalid' ||
    ingredient.denominatorUnit.status === 'invalid'
  )
    notes.push('invalid-unit');
  if (
    (ingredient.strengthValueNormalized.status === 'unknown' &&
      ingredient.strengthValueNormalized.reason === 'ambiguous-decimal') ||
    (ingredient.denominatorValueNormalized.status === 'unknown' &&
      ingredient.denominatorValueNormalized.reason === 'ambiguous-decimal')
  )
    notes.push('ambiguous-decimal');
  return notes;
}

function isHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function subscribeToOnlineStatus(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

function readOnlineStatus(): boolean {
  return navigator.onLine;
}

function useOnlineStatus(): boolean {
  // Server rendering assumes online; the browser snapshot reads the navigator.
  return useSyncExternalStore(
    subscribeToOnlineStatus,
    readOnlineStatus,
    () => true,
  );
}

function DetailBackLink({ query }: { query: string | null }) {
  const target = query
    ? {
        pathname: '/search',
        search: `?${new URLSearchParams({ q: query }).toString()}`,
      }
    : '/search';
  const label = query
    ? `Back to results for ${query}`
    : 'Back to medication search';
  return (
    <Link
      className="detail-back-link"
      to={target}
      tabIndex={0}
      lang={atlasPilot ? 'ro' : undefined}
    >
      {atlasPilot
        ? query
          ? `Înapoi la rezultate: ${query}`
          : 'Înapoi la căutare'
        : label}
    </Link>
  );
}

function Definition({
  label,
  children,
  lang,
}: {
  label: string;
  children: string;
  lang?: 'ro' | undefined;
}) {
  return (
    <div>
      <dt lang={lang}>{label}</dt>
      <dd lang={atlasPilot && children === NOT_PROVIDED ? 'ro' : undefined}>
        {children}
      </dd>
    </div>
  );
}

function IngredientRow({
  medicationIngredient,
  activeIngredient,
}: MedicationProductDetail['ingredients'][number]) {
  const mapped =
    medicationIngredient.mappingStatus === 'confirmed' &&
    activeIngredient !== null;
  const notes = qualityNotes(medicationIngredient);
  return (
    <li className="detail-card">
      <h3>{sourceText(medicationIngredient.sourceIngredientText)}</h3>
      <dl className="detail-list detail-list-compact">
        <Definition label="Mapping status">
          {mapped
            ? 'Confirmed mapping'
            : medicationIngredient.mappingStatus === 'unresolved'
              ? 'Unresolved or ambiguous mapping'
              : 'Confirmed mapping; ingredient record unavailable'}
        </Definition>
        <Definition
          label={mapped ? 'Preferred name' : 'Unconfirmed candidate name'}
        >
          {activeIngredient
            ? sourceText(activeIngredient.preferredName)
            : NOT_PROVIDED}
        </Definition>
        <Definition label="DCI">
          {mapped && activeIngredient
            ? fieldText(activeIngredient.dci)
            : NOT_PROVIDED}
        </Definition>
        <Definition label="Strength as stated by source">
          {fieldText(medicationIngredient.strengthOriginalText)}
        </Definition>
      </dl>
      {notes.length > 0 && (
        <div className="data-quality-note">
          <h4>Data-quality notes</h4>
          <ul>
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

function DocumentRow({
  document,
  online,
}: {
  document: RegulatoryDocument;
  online: boolean;
}) {
  const url = document.url;
  const hasUrl = url.trim().length > 0;
  const canOpen = hasUrl && isHttpUrl(url);
  const titleText = fieldText(document.title);
  return (
    <li className="detail-card">
      <h3>
        <span>{document.type}</span>
        {' — '}
        <span>{titleText}</span>
      </h3>
      <p className="document-link-status" aria-live="polite">
        {!hasUrl ? (
          NOT_PROVIDED
        ) : !canOpen ? (
          'This document URL cannot be opened from this page.'
        ) : online ? (
          <a href={url} target="_blank" rel="noopener noreferrer" tabIndex={0}>
            Open source document in a new tab: {document.type} — {titleText}
          </a>
        ) : (
          'This document link needs an internet connection. It is unavailable while offline.'
        )}
      </p>
      {document.cachedContentReference.status === 'present' &&
        document.cachedContentReference.value.trim() && (
          <p className="detail-note">
            A cached content reference is recorded. Its content is not displayed
            because approval to use cached documents has not been granted.
          </p>
        )}
      <dl className="detail-list detail-list-compact">
        <Definition label="Language">{fieldText(document.language)}</Definition>
        <Definition label="Version">
          {fieldText(document.documentVersion)}
        </Definition>
        <Definition label="Published date">
          {fieldText(document.publishedAt)}
        </Definition>
        <Definition label="Retrieved date">
          {fieldText(document.retrievedAt)}
        </Definition>
        <Definition label="Last checked date">
          {sourceText(document.lastCheckedAt)}
        </Definition>
        <Definition label="Caching rights status">
          {document.cacheRightsStatus}
        </Definition>
      </dl>
    </li>
  );
}

function ClinicalSummarySection({
  product,
  dosageForm,
  documentCount,
}: {
  product: MedicationProductDetail['product'];
  dosageForm: MedicationProductDetail['dosageForm'];
  documentCount: number;
}) {
  return (
    <section aria-labelledby="medication-summary-title">
      <h2 id="medication-summary-title" lang={atlasPilot ? 'ro' : undefined}>
        {atlasPilot ? 'Rezumat clinic' : 'Clinical summary'}
      </h2>
      <div className="detail-card">
        <dl className="detail-list detail-list-compact">
          <Definition
            lang={atlasPilot ? 'ro' : undefined}
            label={
              atlasPilot
                ? 'DCI conform sursei'
                : 'Active ingredient(s) as stated by source'
            }
          >
            {fieldText(product.originalDciText)}
          </Definition>
          <Definition
            lang={atlasPilot ? 'ro' : undefined}
            label={atlasPilot ? 'Concentrație' : 'Strength'}
          >
            {fieldText(product.strengthText)}
          </Definition>
          <Definition
            lang={atlasPilot ? 'ro' : undefined}
            label={atlasPilot ? 'Formă farmaceutică' : 'Dosage form'}
          >
            {dosageForm
              ? sourceText(dosageForm.originalSourceText)
              : NOT_PROVIDED}
          </Definition>
          <Definition label="Route">{fieldText(product.route)}</Definition>
          <Definition label="Authorization status">
            {fieldText(product.authorizationStatus)}
          </Definition>
        </dl>
        <a
          className="detail-status-link"
          href="#medication-documents-title"
          tabIndex={0}
          lang={atlasPilot ? 'ro' : undefined}
        >
          {atlasPilot
            ? `Documente de reglementare (${documentCount})`
            : `Jump to regulatory documents (${documentCount})`}
        </a>
      </div>
    </section>
  );
}

function IdentificationSection({
  product,
}: {
  product: MedicationProductDetail['product'];
}) {
  return (
    <section aria-labelledby="medication-identification-title">
      <h2
        id="medication-identification-title"
        lang={atlasPilot ? 'ro' : undefined}
      >
        {atlasPilot ? 'Date de identificare' : 'Identification'}
      </h2>
      <dl className="detail-list">
        <Definition label="CIM">{fieldText(product.cim)}</Definition>
        <Definition label="Pack/presentation">
          {fieldText(product.presentationOrPackDescription)}
        </Definition>
        <Definition label="Authorization number">
          {fieldText(product.authorizationNumber)}
        </Definition>
        <Definition label="Authorization date">
          {fieldText(product.authorizationDate)}
        </Definition>
        <Definition label="Catalogue status">
          {catalogueStatus(product.status)}
        </Definition>
      </dl>
    </section>
  );
}

function CompositionSection({
  product,
  ingredients,
}: {
  product: MedicationProductDetail['product'];
  ingredients: MedicationProductDetail['ingredients'];
}) {
  const originalDciText = product.originalDciText;
  return (
    <section aria-labelledby="medication-composition-title">
      <h2 id="medication-composition-title">Composition</h2>
      {ingredients.length > 0 ? (
        <ol className="detail-card-list" aria-label="Product ingredients">
          {ingredients.map(({ medicationIngredient, activeIngredient }) => (
            <IngredientRow
              key={medicationIngredient.id}
              medicationIngredient={medicationIngredient}
              activeIngredient={activeIngredient}
            />
          ))}
        </ol>
      ) : originalDciText.status === 'present' ? (
        <p>
          No individual ingredient records are available in the local dataset.
        </p>
      ) : (
        <p>{NOT_PROVIDED}</p>
      )}
    </section>
  );
}

function AtcSection({
  atcCodes,
}: {
  atcCodes: MedicationProductDetail['atcCodes'];
}) {
  return (
    <section aria-labelledby="medication-atc-title">
      <h2 id="medication-atc-title">ATC codes</h2>
      {atcCodes.length === 0 ? (
        <p>{NOT_PROVIDED}</p>
      ) : (
        <ul className="detail-card-list" aria-label="ATC code records">
          {atcCodes.map((code) => (
            <li className="detail-card" key={code.id}>
              <dl className="detail-list detail-list-compact">
                <Definition label="Code">{sourceText(code.code)}</Definition>
                <Definition label="Display name">
                  {fieldText(code.displayName)}
                </Definition>
              </dl>
              {code.illustrative && (
                <p className="detail-note">
                  illustrative, not an official classification
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PartiesSection({
  manufacturers,
  marketingAuthorizationHolder,
}: {
  manufacturers: MedicationProductDetail['manufacturers'];
  marketingAuthorizationHolder: MedicationProductDetail['marketingAuthorizationHolder'];
}) {
  return (
    <section aria-labelledby="medication-parties-title">
      <h2 id="medication-parties-title">
        Manufacturers and marketing authorization holder
      </h2>
      <dl className="detail-list">
        <div>
          <dt>Manufacturer(s)</dt>
          <dd>
            {manufacturers.length === 0
              ? NOT_PROVIDED
              : manufacturers.map((item) => sourceText(item.name)).join(', ')}
          </dd>
        </div>
        <Definition label="Marketing authorization holder">
          {marketingAuthorizationHolder
            ? sourceText(marketingAuthorizationHolder.name)
            : NOT_PROVIDED}
        </Definition>
      </dl>
    </section>
  );
}

function DocumentsSection({
  documents,
  online,
}: {
  documents: MedicationProductDetail['regulatoryDocuments'];
  online: boolean;
}) {
  return (
    <section aria-labelledby="medication-documents-title">
      <h2 id="medication-documents-title" tabIndex={-1}>
        Regulatory documents
      </h2>
      {documents.length === 0 ? (
        <p>{NOT_PROVIDED}</p>
      ) : (
        <ol
          className="detail-card-list"
          aria-label="Regulatory document records"
        >
          {documents.map((document) => (
            <DocumentRow
              key={document.id}
              document={document}
              online={online}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function ProvenanceSection({ detail }: { detail: MedicationProductDetail }) {
  const { product } = detail;
  return (
    <section aria-labelledby="medication-provenance-title">
      <h2 id="medication-provenance-title" lang={atlasPilot ? 'ro' : undefined}>
        {atlasPilot ? 'Sursă și actualizare' : 'Source and dataset provenance'}
      </h2>
      <dl className="detail-list">
        <Definition
          lang={atlasPilot ? 'ro' : undefined}
          label={atlasPilot ? 'Sursă' : 'Data source'}
        >
          {detail.dataSource
            ? sourceText(detail.dataSource.name)
            : NOT_PROVIDED}
        </Definition>
        <Definition label="Source authority">
          {detail.dataSource
            ? sourceText(detail.dataSource.authority)
            : NOT_PROVIDED}
        </Definition>
        <Definition label="Source rights status">
          {detail.dataSource?.rightsStatus ?? NOT_PROVIDED}
        </Definition>
        <Definition label="Dataset version">
          {sourceText(detail.generation.version)}
        </Definition>
        <Definition label="Dataset published date">
          {detail.generation.publishedAt ?? NOT_PROVIDED}
        </Definition>
        <Definition label="Upstream published date">
          {detail.datasetVersion
            ? fieldText(detail.datasetVersion.upstreamPublishedAt)
            : NOT_PROVIDED}
        </Definition>
        <Definition label="Imported date">
          {sourceText(detail.generation.importedAt)}
        </Definition>
        <Definition
          lang={atlasPilot ? 'ro' : undefined}
          label={atlasPilot ? 'Data descărcării' : 'Downloaded date'}
        >
          {sourceText(detail.generation.downloadedAt)}
        </Definition>
        <Definition label="Local download age">
          {datasetAgeText(detail.generation.downloadedAt)}
        </Definition>
        <Definition label="Product source version">
          {sourceText(product.sourceVersion)}
        </Definition>
        <Definition label="First seen at">
          {sourceText(product.firstSeenAt)}
        </Definition>
        <Definition label="Last seen at">
          {sourceText(product.lastSeenAt)}
        </Definition>
      </dl>
    </section>
  );
}

function ProductDetail({
  detail,
  online,
  isFavorite,
  favoriteBusy,
  favoriteError,
  favoriteNotice,
  onToggleFavorite,
}: {
  detail: MedicationProductDetail;
  online: boolean;
  isFavorite: boolean | null;
  favoriteBusy: boolean;
  favoriteError: string;
  favoriteNotice: string;
  onToggleFavorite: () => void;
}) {
  const { product } = detail;
  return (
    <>
      <h1 id="medication-detail-title" tabIndex={-1}>
        {sourceText(product.commercialName)}
      </h1>
      {atlasPilot && (
        <p className="atlas-identity" lang="ro">
          {fieldText(product.strengthText)}
          {detail.dosageForm &&
            ` · ${sourceText(detail.dosageForm.originalSourceText)}`}
          <br />
          DCI: {fieldText(product.originalDciText)}
        </p>
      )}
      {isFavorite === null ? (
        <button
          className="favorite-toggle"
          type="button"
          disabled
          lang={atlasPilot ? 'ro' : undefined}
        >
          {favoriteError
            ? atlasPilot
              ? 'Favorit · Indisponibil'
              : 'Favorite unavailable'
            : atlasPilot
              ? 'Favorit · Se încarcă'
              : 'Loading favorite'}
        </button>
      ) : (
        <button
          className="favorite-toggle"
          type="button"
          aria-pressed={isFavorite}
          lang={atlasPilot ? 'ro' : undefined}
          disabled={favoriteBusy}
          onClick={onToggleFavorite}
        >
          {atlasPilot ? 'Medicament favorit' : 'Favorite'}
          <span aria-hidden="true">
            {atlasPilot
              ? isFavorite
                ? ' · Salvat'
                : ' · Nesalvat'
              : isFavorite
                ? ' · Saved'
                : ' · Not saved'}
          </span>
        </button>
      )}
      {favoriteError && <p role="alert">{favoriteError}</p>}
      {favoriteNotice && (
        <p role="status" aria-live="polite">
          {favoriteNotice}
        </p>
      )}
      <p className="lead">
        Product information copied from the active local dataset.
      </p>
      {detail.generation.synthetic && (
        <p className="synthetic-label">Synthetic dataset</p>
      )}
      {product.status === 'removed' && (
        <p className="detail-banner" role="status">
          This product is marked removed in the active local dataset.
        </p>
      )}
      {product.status === 'unresolved' && (
        <p className="detail-banner" role="status">
          This product record is unresolved in the active local dataset.
        </p>
      )}
      <ClinicalSummarySection
        product={product}
        dosageForm={detail.dosageForm}
        documentCount={detail.regulatoryDocuments.length}
      />
      <CompositionSection product={product} ingredients={detail.ingredients} />
      <DocumentsSection
        documents={detail.regulatoryDocuments}
        online={online}
      />
      <IdentificationSection product={product} />
      <AtcSection atcCodes={detail.atcCodes} />
      <PartiesSection
        manufacturers={detail.manufacturers}
        marketingAuthorizationHolder={detail.marketingAuthorizationHolder}
      />
      <ProvenanceSection detail={detail} />
    </>
  );
}

/**
 * Whether focus has moved somewhere the user is working with. Focus resting on
 * the document body, on `<main>`, on the route loading placeholder, on the page
 * section itself or on the heading of a previous page state was never moved by
 * the user, so a state change may move it. Anything else - a link, a button, an
 * input - was reached deliberately and keeps its focus (GPT-6 review fix 3).
 */
function focusWasMoved(active: Element | null, page: HTMLElement | null) {
  if (active === null || active === document.body) return false;
  if (active instanceof HTMLHeadingElement && active.tabIndex === -1)
    return false;
  if (page !== null && active === page) return false;
  if (active instanceof HTMLElement && active.tagName === 'MAIN') return false;
  if (
    active instanceof HTMLElement &&
    active.closest('[data-route-loading]') !== null
  )
    return false;
  return true;
}

function detailDocumentTitle(pageState: MedicationDetailPageState): string {
  switch (pageState.status) {
    case 'loading':
      return formatDocumentTitle('Loading medication detail');
    case 'success': {
      const commercialName = pageState.detail.product.commercialName.trim();
      return formatDocumentTitle(commercialName || 'Medication detail');
    }
    case 'not-found':
      return formatDocumentTitle('Product not found');
    case 'no-data':
    case 'error':
      return formatDocumentTitle('Medication detail unavailable');
  }
}

/** Accessible, local-only view of one product in the active generation. */
export function MedicationDetailPage({
  onPreview,
  productId,
  dataset,
  detail,
  preferences,
}: {
  onPreview?: ((id: MedicationProductId) => void) | undefined;
  productId: string;
  dataset: DatasetStateSource;
  detail: MedicationDetailService;
  preferences: PreferencesService;
}) {
  const [searchParams] = useSearchParams();
  const returnQuery = searchParams.get('q');
  const { pageState, retry } = useMedicationDetail(
    medicationIdFromPathSegment(productId),
    dataset,
    detail,
  );
  const online = useOnlineStatus();
  const page = useRef<HTMLElement>(null);
  // This route's chunk resolves after the App's pathname effect, so the heading
  // takes the pending route focus once it is in the document.
  useRouteHeadingFocus();
  useDocumentTitle(detailDocumentTitle(pageState));
  const favoriteProduct =
    pageState.status === 'success' ? pageState.detail.product : null;
  const favoriteProductId = favoriteProduct?.id ?? null;
  const [favoriteState, setFavoriteState] = useState<FavoriteViewState | null>(
    null,
  );
  const activeFavoriteState =
    favoriteState?.productId === favoriteProductId ? favoriteState : null;
  const isFavorite =
    activeFavoriteState?.status === 'ready'
      ? activeFavoriteState.isFavorite
      : null;
  const favoriteBusy = activeFavoriteState?.busy ?? false;
  const favoriteError = activeFavoriteState?.error ?? '';
  const favoriteNotice = activeFavoriteState?.notice ?? '';

  useEffect(() => {
    if (!favoriteProductId) return;
    let current = true;
    void preferences.isFavorite(favoriteProductId).then(
      (value) => {
        if (current)
          setFavoriteState({
            productId: favoriteProductId,
            status: 'ready',
            isFavorite: value,
            busy: false,
            error: '',
            notice: '',
          });
      },
      () => {
        if (current)
          setFavoriteState({
            productId: favoriteProductId,
            status: 'error',
            isFavorite: null,
            busy: false,
            error: 'Favorite status could not be read from this browser.',
            notice: '',
          });
      },
    );
    return () => {
      current = false;
    };
  }, [favoriteProductId, preferences]);

  useEffect(() => {
    const section = page.current;
    if (focusWasMoved(document.activeElement, section)) return;
    section?.querySelector<HTMLElement>('h1[tabindex="-1"]')?.focus();
  }, [pageState.status]);

  async function toggleFavorite() {
    if (!favoriteProduct || isFavorite === null || favoriteBusy) return;
    const wasFavorite = isFavorite;
    setFavoriteState((current) =>
      current?.productId === favoriteProduct.id && current.status === 'ready'
        ? { ...current, busy: true, error: '', notice: '' }
        : current,
    );
    try {
      if (wasFavorite) {
        await preferences.removeFavorite(favoriteProduct.id);
        setFavoriteState({
          productId: favoriteProduct.id,
          status: 'ready',
          isFavorite: false,
          busy: false,
          error: '',
          notice: 'Removed from local favorites.',
        });
      } else {
        await preferences.addFavorite({
          productId: favoriteProduct.id,
          lastKnownDisplayName: favoriteProduct.commercialName,
          lastKnownDatasetVersionId: favoriteProduct.datasetVersionId,
        });
        setFavoriteState({
          productId: favoriteProduct.id,
          status: 'ready',
          isFavorite: true,
          busy: false,
          error: '',
          notice: 'Added to local favorites.',
        });
      }
    } catch {
      setFavoriteState((current) => ({
        productId: favoriteProduct.id,
        status: 'ready',
        isFavorite:
          current?.productId === favoriteProduct.id &&
          current.status === 'ready'
            ? current.isFavorite
            : wasFavorite,
        busy: false,
        error: wasFavorite
          ? 'Favorite could not be removed. Your previous state is unchanged.'
          : 'Favorite could not be saved. Your previous state is unchanged.',
        notice: '',
      }));
    }
  }

  return (
    <section
      ref={page}
      className={
        atlasPilot
          ? 'medication-detail-page atlas-pilot'
          : 'medication-detail-page'
      }
      aria-labelledby="medication-detail-title"
      aria-busy={pageState.status === 'loading'}
      data-testid="medication-detail-page"
    >
      <DetailBackLink query={returnQuery} />
      {pageState.status === 'loading' && (
        <>
          <h1 id="medication-detail-title" tabIndex={-1}>
            Loading medication detail
          </h1>
          <p role="status">Reading the active local medication dataset.</p>
        </>
      )}
      {pageState.status === 'not-found' && (
        <>
          <h1 id="medication-detail-title" tabIndex={-1}>
            Product not found
          </h1>
          <p role="status">
            This product was not found in the active local dataset. Its link may
            be outdated after a dataset update.
          </p>
        </>
      )}
      {pageState.status === 'no-data' && (
        <>
          <h1 id="medication-detail-title" tabIndex={-1}>
            Medication detail is unavailable
          </h1>
          <p role="status">{pageState.message}</p>
          <Link className="detail-status-link" to="/status" tabIndex={0}>
            Check dataset status
          </Link>
        </>
      )}
      {pageState.status === 'error' && (
        <>
          <h1 id="medication-detail-title" tabIndex={-1}>
            Medication detail is temporarily unavailable
          </h1>
          <p role="alert">
            {pageState.cause === 'integrity'
              ? 'Some locally stored records for this product are missing or damaged. The source may have provided them. Check dataset status.'
              : 'Medication detail could not be read. Try again or check dataset status.'}
          </p>
          <button type="button" onClick={retry}>
            Retry medication detail
          </button>
          <Link className="detail-status-link" to="/status" tabIndex={0}>
            Check dataset status
          </Link>
        </>
      )}
      {import.meta.env.MODE === 'clinical-preview' &&
        onPreview &&
        favoriteProduct &&
        pageState.status === 'success' &&
        pageState.detail.generation.synthetic && (
          <Link
            tabIndex={0}
            to="/interactions"
            onClick={() => onPreview(favoriteProduct.id)}
          >
            Add to interaction preview
          </Link>
        )}
      {pageState.status === 'success' && (
        <ProductDetail
          detail={pageState.detail}
          online={online}
          isFavorite={isFavorite}
          favoriteBusy={favoriteBusy}
          favoriteError={favoriteError}
          favoriteNotice={favoriteNotice}
          onToggleFavorite={() => void toggleFavorite()}
        />
      )}
    </section>
  );
}
