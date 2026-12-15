// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import {
  MedicationDetailIntegrityError,
  MISSING,
  presentField,
  unknownField,
  type DatasetStateSource,
  type DatasetUpdateState,
  type FieldState,
  type LocalDatasetGeneration,
  type MedicationProductDetail,
} from '@intermed/domain';
import {
  atc,
  document,
  dosageForm,
  emptyCatalogue,
  ingredient,
  join,
  manufacturer,
  holder,
  product as makeProduct,
} from '../../../../tests/domain/builders';
import type { MedicationDetailService } from '../application/medication-detail';
import type { PreferencesService } from '../application/preferences';
import { MedicationDetailPage } from './MedicationDetailPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  globalThis.document.title = '';
});

function fixtureProduct(
  status: 'active' | 'removed' | 'unresolved' = 'active',
) {
  const form = dosageForm('DF-DETAIL', 'fictional capsule form');
  const atcCode = atc('ATC-DETAIL', 'SYN-DETAIL');
  const maker = manufacturer('MF-DETAIL', 'Fictional Works');
  const secondMaker = manufacturer('MF-DETAIL-SECOND', 'Imaginary Labs');
  const authorizationHolder = holder('MAH-DETAIL', 'Fictional Holder');
  const product = makeProduct('SP-DETAIL', 'Fictivol detail', {
    cim: presentField('CIM-FICTIONAL-17'),
    originalDciText: presentField('Original source DCI'),
    strengthText: presentField('500,125 mg?'),
    dosageFormId: presentField(form.id),
    route: presentField('fictional-route-text'),
    atcCodeIds: [atcCode.id],
    manufacturerIds: [maker.id, secondMaker.id],
    marketingAuthorizationHolderId: presentField(authorizationHolder.id),
    authorizationNumber: presentField('AUTH-SYNTHETIC-17'),
    authorizationDate: presentField('2026-09-17'),
    authorizationStatus: presentField('synthetic status text'),
    presentationOrPackDescription: presentField('10 fictional units'),
    regulatoryDocumentIds: [],
    sourceVersion: 'source-version-verbatim',
    firstSeenAt: '2026-09-01T00:00:00Z',
    lastSeenAt: '2026-10-01T00:00:00Z',
    status,
  });
  return {
    product,
    dosageForm: form,
    atcCode,
    manufacturers: [maker, secondMaker],
    authorizationHolder,
  };
}

function fixtureIngredients(
  product: MedicationProductDetail['product'],
): MedicationProductDetail['ingredients'] {
  const mappedIngredient = ingredient(
    'AI-DETAIL',
    'Preferred fictitious name',
    {
      dci: presentField('Source DCI text'),
    },
  );
  const mappedJoin = join(
    'MI-DETAIL-MAPPED',
    product.id,
    'Fictional ingredient text from source',
    {
      ingredientId: presentField(mappedIngredient.id),
      strengthValue: presentField('500,125'),
      strengthValueNormalized: unknownField('ambiguous-decimal'),
      strengthUnit: {
        status: 'invalid',
        sourceText: 'mg?',
        reason: 'unrecognized-unit',
      },
      strengthOriginalText: presentField('500,125 mg?'),
      mappingStatus: 'confirmed',
    },
  );
  const unresolvedJoin = join(
    'MI-DETAIL-UNRESOLVED',
    product.id,
    'Fictional unresolved ingredient text',
    {
      ingredientId: MISSING,
      strengthOriginalText: MISSING,
      mappingStatus: 'unresolved',
    },
  );
  return [
    { medicationIngredient: mappedJoin, activeIngredient: mappedIngredient },
    { medicationIngredient: unresolvedJoin, activeIngredient: null },
  ];
}

function fixtureDocuments(
  product: MedicationProductDetail['product'],
): MedicationProductDetail['regulatoryDocuments'] {
  const rcp = {
    ...document('RD-DETAIL-RCP', product.id),
    type: 'RCP' as const,
    title: presentField('Fictional RCP reference'),
    url: 'https://example.invalid/fictional/rcp',
    language: presentField('ro-fictional'),
    documentVersion: presentField('edition-fictional-1'),
    publishedAt: presentField('2026-08-01T00:00:00Z'),
    retrievedAt: presentField('2026-08-02T00:00:00Z'),
  };
  const pil = {
    ...document('RD-DETAIL-PIL', product.id),
    type: 'PIL' as const,
    title: presentField('Fictional PIL reference'),
    url: '',
    language: MISSING,
    documentVersion: MISSING,
    publishedAt: MISSING,
    retrievedAt: MISSING,
    cachedContentReference: presentField('synthetic-cached-content-reference'),
    cacheRightsStatus: 'prohibited' as const,
  };
  return [rcp, pil];
}

function fixtureProvenance(): Pick<
  MedicationProductDetail,
  'generation' | 'dataSource' | 'datasetVersion'
> {
  const catalogue = emptyCatalogue();
  const source = catalogue.dataSources[0];
  const version = catalogue.datasetVersions[0];
  if (!source || !version)
    throw new Error('The synthetic provenance is missing');
  const datasetVersion = {
    ...version,
    version: 'synthetic-detail-v1',
    publishedAt: presentField('2026-10-02T00:00:00Z'),
    upstreamPublishedAt: presentField('2026-10-05T00:00:00Z'),
    importedAt: '2026-10-03T00:00:00Z',
  };
  const generation: LocalDatasetGeneration = {
    generationId: 'generation-synthetic-detail',
    dataset: 'synthetic-medication-catalogue',
    version: datasetVersion.version,
    schemaVersion: 'medication-catalogue-1',
    sourceIds: [source.id],
    publishedAt: '2026-10-02T00:00:00Z',
    importedAt: datasetVersion.importedAt,
    downloadedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
    checksum: 'synthetic-detail-checksum',
    coverage: 'Fictional fixture only.',
    recordCounts: { products: 1 },
    synthetic: true,
  };
  return { generation, dataSource: source, datasetVersion };
}

function detail(
  status: 'active' | 'removed' | 'unresolved' = 'active',
  composition: {
    readonly originalDciText?: FieldState<string>;
    readonly ingredients?: MedicationProductDetail['ingredients'];
  } = {},
) {
  const { product, dosageForm, atcCode, manufacturers, authorizationHolder } =
    fixtureProduct(status);
  const documents = fixtureDocuments(product);
  const { generation, dataSource, datasetVersion } = fixtureProvenance();
  const composedProduct = composition.originalDciText
    ? { ...product, originalDciText: composition.originalDciText }
    : product;
  return {
    generation,
    product: {
      ...composedProduct,
      regulatoryDocumentIds: documents.map((document) => document.id),
    },
    ingredients: composition.ingredients ?? fixtureIngredients(composedProduct),
    dosageForm,
    atcCodes: [atcCode],
    manufacturers,
    marketingAuthorizationHolder: authorizationHolder,
    regulatoryDocuments: documents,
    dataSource,
    datasetVersion,
  } satisfies MedicationProductDetail;
}

function dataset(state: DatasetUpdateState): DatasetStateSource {
  return { getState: () => state, subscribe: () => () => {} };
}

function renderPage(
  state: DatasetUpdateState,
  service: MedicationDetailService = {
    productDetail: vi.fn(async () => detail()),
  },
  route = '/medication/synthetic-product-id',
  preferences: PreferencesService = emptyPreferences(),
) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <MedicationDetailPage
        productId="synthetic-product-id"
        dataset={dataset(state)}
        detail={service}
        preferences={preferences}
      />
    </MemoryRouter>,
  );
}

function emptyPreferences(
  overrides: Partial<PreferencesService> = {},
): PreferencesService {
  return {
    listFavorites: async () => [],
    isFavorite: async () => false,
    addFavorite: async (input) => ({
      ...input,
      createdAt: '2026-10-09T00:00:00.000Z',
      status: 'unresolved',
    }),
    removeFavorite: async () => undefined,
    listRecentSearches: async () => [],
    recordOpenedSearch: async () => {
      throw new Error('Unexpected recent search');
    },
    clearRecentSearches: async () => undefined,
    exportPreferences: async (exportedAt) => ({
      format: 'intermed-preferences',
      version: 1,
      exportedAt,
      favorites: [],
      recentSearches: [],
    }),
    previewFavoritesRestore: async () => ({
      ok: true,
      preview: {
        exportedAt: '2026-10-09T00:00:00.000Z',
        totalInBackup: 0,
        duplicateInBackup: 0,
        newCount: 0,
        existingCount: 0,
        ignoredRecentSearchesCount: 0,
        favorites: [],
      },
    }),
    restoreFavorites: async () => ({
      status: 'restored',
      addedCount: 0,
      existingCount: 0,
    }),
    clearAllLocalData: async () => ({ status: 'cleared' }),
    ...overrides,
  };
}

const ready: DatasetUpdateState = {
  status: 'ready',
  generation: detail().generation,
};

it('adds a favorite from detail after storage confirms the write', async () => {
  const user = userEvent.setup();
  const current = detail();
  const addFavorite = vi.fn(async (input) => ({
    ...input,
    createdAt: '2026-10-09T00:00:00.000Z',
    status: 'available' as const,
  }));
  const service = emptyPreferences({ addFavorite });
  renderPage(ready, { productDetail: async () => current }, undefined, service);

  const button = await screen.findByRole('button', {
    name: 'Favorite',
  });
  expect(button).toHaveAttribute('aria-pressed', 'false');
  expect(button).toHaveTextContent('Not saved');
  expect(button).toHaveClass('favorite-toggle');
  await user.click(button);

  await waitFor(() => {
    expect(button).toHaveAttribute('aria-pressed', 'true');
  });
  expect(button).toHaveAccessibleName('Favorite');
  expect(button).toHaveTextContent('Saved');
  expect(addFavorite).toHaveBeenCalledWith({
    productId: current.product.id,
    lastKnownDisplayName: current.product.commercialName,
    lastKnownDatasetVersionId: current.product.datasetVersionId,
  });
  expect(screen.getByText('Added to local favorites.')).toBeVisible();
});

it('keeps the prior favorite state and explains a failed write', async () => {
  const user = userEvent.setup();
  const failure = new Error('synthetic write failure');
  const service = emptyPreferences({
    addFavorite: async () => {
      throw failure;
    },
  });
  renderPage(ready, undefined, undefined, service);

  const button = await screen.findByRole('button', {
    name: 'Favorite',
  });
  await user.click(button);

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Favorite could not be saved. Your previous state is unchanged.',
  );
  expect(screen.getByRole('button', { name: 'Favorite' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
});

it('removes an existing favorite only after storage confirms the write', async () => {
  const user = userEvent.setup();
  const removeFavorite = vi.fn(async () => undefined);
  const service = emptyPreferences({
    isFavorite: async () => true,
    removeFavorite,
  });
  renderPage(ready, undefined, undefined, service);

  const button = await screen.findByRole('button', {
    name: 'Favorite',
  });
  expect(button).toHaveAttribute('aria-pressed', 'true');
  expect(button).toHaveTextContent('Saved');
  await user.click(button);

  expect(removeFavorite).toHaveBeenCalledWith(detail().product.id);
  await waitFor(() => {
    expect(button).toHaveAttribute('aria-pressed', 'false');
  });
  expect(button).toHaveAccessibleName('Favorite');
  expect(button).toHaveTextContent('Not saved');
  expect(screen.getByText('Removed from local favorites.')).toBeVisible();
});

it('keeps an existing favorite selected when its removal fails', async () => {
  const user = userEvent.setup();
  const service = emptyPreferences({
    isFavorite: async () => true,
    removeFavorite: async () => {
      throw new Error('synthetic write failure');
    },
  });
  renderPage(ready, undefined, undefined, service);

  await user.click(await screen.findByRole('button', { name: 'Favorite' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Favorite could not be removed. Your previous state is unchanged.',
  );
  expect(screen.getByRole('button', { name: 'Favorite' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

it('keeps a stable accessible name and toggles both states via keyboard', async () => {
  const user = userEvent.setup();
  const current = detail();
  let stored = false;
  const service = emptyPreferences({
    isFavorite: vi.fn(async () => stored),
    addFavorite: vi.fn(async (input) => {
      stored = true;
      return {
        ...input,
        createdAt: '2026-10-09T00:00:00.000Z',
        status: 'available' as const,
      };
    }),
    removeFavorite: vi.fn(async () => {
      stored = false;
    }),
  });
  renderPage(ready, { productDetail: async () => current }, undefined, service);

  const toggle = await screen.findByRole('button', { name: 'Favorite' });
  expect(toggle).toHaveAccessibleName('Favorite');
  expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(toggle).toHaveTextContent('Not saved');

  toggle.focus();
  expect(toggle).toHaveFocus();
  await user.keyboard('{Enter}');

  await waitFor(() => {
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
  });
  expect(toggle).toHaveAccessibleName('Favorite');
  expect(toggle).toHaveTextContent('Saved');
  expect(toggle).toHaveFocus();
  expect(screen.getByRole('status')).toHaveTextContent(
    'Added to local favorites.',
  );

  await user.keyboard(' ');

  await waitFor(() => {
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });
  expect(toggle).toHaveAccessibleName('Favorite');
  expect(toggle).toHaveTextContent('Not saved');
  expect(toggle).toHaveFocus();
  expect(screen.getByRole('status')).toHaveTextContent(
    'Removed from local favorites.',
  );
});

it('shows loading without opening a reader while the local store is opening', () => {
  const productDetail = vi.fn(async () => detail());
  renderPage({ status: 'opening' }, { productDetail });

  expect(
    screen.getByRole('heading', { name: 'Loading medication detail' }),
  ).toBeVisible();
  expect(productDetail).not.toHaveBeenCalled();
});

it('shows why a product is absent from the active generation and preserves the search query', async () => {
  const productDetail = vi.fn(async () => null);
  renderPage(
    ready,
    { productDetail },
    '/medication/synthetic-product-id?q=Fictivol+detail',
  );

  expect(
    await screen.findByText(
      /This product was not found in the active local dataset/,
    ),
  ).toBeVisible();
  const backLink = screen.getByRole('link', {
    name: 'Back to results for Fictivol detail',
  });
  expect(backLink).toHaveAttribute(
    'href',
    `/search?${new URLSearchParams({ q: 'Fictivol detail' }).toString()}`,
  );
});

it.each([
  [
    'never-downloaded',
    { status: 'never-downloaded' } as const,
    'No medication dataset has been downloaded into this browser. Search is unavailable until a dataset is active.',
  ],
  [
    'evicted',
    { status: 'evicted', generationId: 'generation-evicted' } as const,
    'The downloaded dataset is missing from this browser. It may have been evicted or deleted. Search is unavailable until data is restored.',
  ],
  [
    'storage-restricted',
    { status: 'storage-restricted' } as const,
    'This browser or profile restricts local storage. No medication dataset is available for search.',
  ],
  [
    'storage-unavailable',
    { status: 'storage-unavailable' } as const,
    'This browser does not expose a local database. Nothing can be stored or searched here.',
  ],
])('reuses the honest part A wording for %s data', (_name, state, message) => {
  const productDetail = vi.fn(async () => detail());
  renderPage(state, { productDetail });

  expect(screen.getByRole('status')).toHaveTextContent(message);
  expect(
    screen.getByRole('link', { name: 'Check dataset status' }),
  ).toHaveAttribute('href', '/status');
  expect(productDetail).not.toHaveBeenCalled();
});

it('reports a local read error without surfacing details and retries', async () => {
  const user = userEvent.setup();
  const productDetail = vi
    .fn<MedicationDetailService['productDetail']>()
    .mockRejectedValueOnce(new Error('synthetic local read failure'))
    .mockResolvedValueOnce(detail());
  renderPage(ready, { productDetail });

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Medication detail could not be read. Try again or check dataset status.',
  );
  expect(
    screen.queryByText('synthetic local read failure'),
  ).not.toBeInTheDocument();
  await user.click(
    screen.getByRole('button', { name: 'Retry medication detail' }),
  );
  expect(
    await screen.findByRole('heading', { name: 'Fictivol detail' }),
  ).toBeVisible();
  expect(productDetail).toHaveBeenCalledTimes(2);
});

it('reports damaged local records instead of blaming the source', async () => {
  renderPage(ready, {
    productDetail: vi.fn(async () => {
      throw new MedicationDetailIntegrityError('ATCCode');
    }),
  });

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent(
    'Some locally stored records for this product are missing or damaged. The source may have provided them. Check dataset status.',
  );
  expect(screen.queryByText('Not provided by source')).not.toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'Retry medication detail' }),
  ).toBeVisible();
  expect(
    screen.getByRole('link', { name: 'Check dataset status' }),
  ).toHaveAttribute('href', '/status');
});

it('renders source fields, composition, regulatory references and provenance verbatim', async () => {
  const item = detail();
  renderPage(ready, { productDetail: vi.fn(async () => item) });

  expect(
    await screen.findByRole('heading', { name: 'Fictivol detail' }),
  ).toBeVisible();
  for (const sectionName of [
    'Identification',
    'Composition',
    'ATC codes',
    'Manufacturers and marketing authorization holder',
    'Regulatory documents',
    'Source and dataset provenance',
  ])
    expect(
      screen.getByRole('heading', { name: sectionName, level: 2 }),
    ).toBeVisible();

  for (const exactText of [
    'CIM-FICTIONAL-17',
    'Source DCI text',
    '500,125 mg?',
    'fictional capsule form',
    'fictional-route-text',
    '10 fictional units',
    'AUTH-SYNTHETIC-17',
    '2026-09-17',
    'synthetic status text',
    'Fictional ingredient text from source',
    'Source DCI text',
    'Preferred fictitious name',
    'Fictional unresolved ingredient text',
    'SYN-DETAIL',
    'Synthetic illustrative class',
    'Fictional Holder',
    'Fictional RCP reference',
    'Fictional PIL reference',
    'ro-fictional',
    'edition-fictional-1',
    '2026-08-01T00:00:00Z',
    '2026-08-02T00:00:00Z',
    'Synthetic InterMED medication fixture',
    'none',
    'synthetic-detail-v1',
    '2026-10-02T00:00:00Z',
    '2026-10-05T00:00:00Z',
    '2026-10-03T00:00:00Z',
    'source-version-verbatim',
    '2026-09-01T00:00:00Z',
    '2026-10-01T00:00:00Z',
    'Synthetic dataset',
    'invalid-unit',
    'ambiguous-decimal',
    'Unresolved or ambiguous mapping',
  ])
    for (const element of screen.getAllByText(exactText, { exact: true }))
      expect(element).toBeVisible();

  expect(screen.getByText('Fictional Works, Imaginary Labs')).toBeVisible();

  expect(
    screen.getByText('illustrative, not an official classification', {
      exact: true,
    }),
  ).toBeVisible();
  expect(screen.getByText('2 days ago', { exact: true })).toBeVisible();
  expect(
    screen.getAllByText('Not provided by source', { exact: true }).length,
  ).toBeGreaterThan(0);
  expect(
    screen.getAllByText('unresolved', { exact: true }).length,
  ).toBeGreaterThan(0);
  const rcpLink = screen.getByRole('link', {
    name: 'Open source document in a new tab: RCP — Fictional RCP reference',
  });
  expect(rcpLink).toHaveAttribute(
    'href',
    'https://example.invalid/fictional/rcp',
  );
  expect(rcpLink).toHaveAttribute('target', '_blank');
  expect(rcpLink).toHaveAttribute('rel', 'noopener noreferrer');
  expect(
    screen.getByText(
      'A cached content reference is recorded. Its content is not displayed because approval to use cached documents has not been granted.',
    ),
  ).toBeVisible();
  expect(
    screen.queryByText('synthetic-cached-content-reference'),
  ).not.toBeInTheDocument();
});

it('states the source active-ingredient text before the individual ingredient rows', async () => {
  renderPage(ready, { productDetail: vi.fn(async () => detail()) });

  expect(
    await screen.findByRole('heading', { name: 'Fictivol detail' }),
  ).toBeVisible();
  const composition = screen.getByRole('region', { name: 'Composition' });
  expect(
    screen.getByText('Active ingredient(s) as stated by source'),
  ).toBeVisible();
  const summary = screen.getByRole('region', { name: 'Clinical summary' });
  const sourceDci = within(summary).getByText('Original source DCI', {
    exact: true,
  });
  expect(sourceDci).toBeVisible();
  // The verbatim source text comes first; the individual rows follow it.
  const firstIngredientRow = within(composition).getAllByRole('listitem')[0]!;
  expect(
    sourceDci.compareDocumentPosition(firstIngredientRow) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(within(composition).getAllByRole('listitem').length).toBeGreaterThan(
    0,
  );
});

it('explains a composition that has source DCI text but no ingredient records', async () => {
  renderPage(ready, {
    productDetail: vi.fn(async () =>
      detail('active', {
        originalDciText: presentField('Synthetic verbatim source DCI text'),
        ingredients: [],
      }),
    ),
  });

  expect(
    await screen.findByRole('heading', { name: 'Fictivol detail' }),
  ).toBeVisible();
  const composition = screen.getByRole('region', { name: 'Composition' });
  expect(
    within(screen.getByRole('region', { name: 'Clinical summary' })).getByText(
      'Synthetic verbatim source DCI text',
    ),
  ).toBeVisible();
  expect(
    within(composition).getByText(
      'No individual ingredient records are available in the local dataset.',
    ),
  ).toBeVisible();
  expect(
    within(composition).queryByText('Not provided by source'),
  ).not.toBeInTheDocument();
});

it('calls the composition missing only when the source provided neither', async () => {
  renderPage(ready, {
    productDetail: vi.fn(async () =>
      detail('active', { originalDciText: MISSING, ingredients: [] }),
    ),
  });

  expect(
    await screen.findByRole('heading', { name: 'Fictivol detail' }),
  ).toBeVisible();
  const composition = screen.getByRole('region', { name: 'Composition' });
  expect(
    screen.getByText('Active ingredient(s) as stated by source'),
  ).toBeVisible();
  expect(
    within(composition).getAllByText('Not provided by source', { exact: true })
      .length,
  ).toBeGreaterThan(0);
  expect(
    within(composition).queryByText(
      'No individual ingredient records are available in the local dataset.',
    ),
  ).not.toBeInTheDocument();
});

it('shows removed and unresolved catalogue banners clearly', async () => {
  const removed = detail('removed');
  const { rerender } = render(
    <MemoryRouter>
      <MedicationDetailPage
        productId="synthetic-product-id"
        dataset={dataset({ status: 'ready', generation: removed.generation })}
        detail={{ productDetail: vi.fn(async () => removed) }}
        preferences={emptyPreferences()}
      />
    </MemoryRouter>,
  );
  expect(
    await screen.findByText(
      'This product is marked removed in the active local dataset.',
    ),
  ).toBeVisible();

  const unresolved = detail('unresolved');
  rerender(
    <MemoryRouter>
      <MedicationDetailPage
        productId="synthetic-product-id"
        dataset={dataset({
          status: 'ready',
          generation: unresolved.generation,
        })}
        detail={{ productDetail: vi.fn(async () => unresolved) }}
        preferences={emptyPreferences()}
      />
    </MemoryRouter>,
  );
  expect(
    await screen.findByText(
      'This product record is unresolved in the active local dataset.',
    ),
  ).toBeVisible();
});

it('shows the document link as unavailable without an online connection', async () => {
  vi.stubGlobal('navigator', { onLine: false });
  const item = detail();
  renderPage(ready, { productDetail: vi.fn(async () => item) });

  expect(
    await screen.findByText(
      'This document link needs an internet connection. It is unavailable while offline.',
    ),
  ).toBeVisible();
  expect(
    screen.queryByRole('link', {
      name: /Open source document in a new tab: RCP/,
    }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByText('Fictional RCP reference', { exact: true }),
  ).toBeVisible();
});

/** A detail read the test settles itself, so focus can move while it is open. */
function pendingDetail(): {
  readonly productDetail: MedicationDetailService['productDetail'];
  settle: () => void;
} {
  let settle: () => void = () => {};
  const productDetail = vi.fn(
    () =>
      new Promise<MedicationProductDetail>((resolve) => {
        settle = () => resolve(detail());
      }),
  );
  return {
    productDetail: productDetail as MedicationDetailService['productDetail'],
    settle: () => settle(),
  };
}

it('keeps focus on an element the user reached while the read was loading', async () => {
  const read = pendingDetail();
  renderPage(ready, { productDetail: read.productDetail });

  const backLink = screen.getByRole('link', {
    name: 'Back to medication search',
  });
  act(() => backLink.focus());
  expect(backLink).toHaveFocus();

  // The read settles after the user moved focus: the heading must not steal
  // it back (GPT-6 review fix 3).
  await act(async () => read.settle());

  expect(backLink).toHaveFocus();
});

it('focuses the heading when the read settles and focus was never moved', async () => {
  const read = pendingDetail();
  renderPage(ready, { productDetail: read.productDetail });

  // The loading state's heading holds focus; nothing interactive was reached.
  expect(
    screen.getByRole('heading', { name: 'Loading medication detail' }),
  ).toHaveFocus();
  await act(async () => read.settle());

  expect(
    screen.getByRole('heading', { name: 'Fictivol detail' }),
  ).toHaveFocus();
});

it('updates document.title across loading, success, empty commercialName, not-found, no-data and error states', async () => {
  const read = pendingDetail();
  renderPage(ready, { productDetail: read.productDetail });
  expect(globalThis.document.title).toBe(
    'Loading medication detail · InterMED · Development',
  );

  await act(async () => read.settle());
  expect(globalThis.document.title).toBe(
    'Fictivol detail · InterMED · Development',
  );

  cleanup();
  const base = detail();
  const unnamed: MedicationProductDetail = {
    ...base,
    product: { ...base.product, commercialName: '   ' },
  };
  renderPage(ready, { productDetail: vi.fn(async () => unnamed) });
  expect(
    await screen.findByRole('heading', { name: 'Not provided by source' }),
  ).toBeVisible();
  await waitFor(() =>
    expect(globalThis.document.title).toBe(
      'Medication detail · InterMED · Development',
    ),
  );

  cleanup();
  renderPage(ready, { productDetail: vi.fn(async () => null) });
  expect(
    await screen.findByRole('heading', { name: 'Product not found' }),
  ).toBeVisible();
  await waitFor(() =>
    expect(globalThis.document.title).toBe(
      'Product not found · InterMED · Development',
    ),
  );

  cleanup();
  renderPage(
    { status: 'never-downloaded' },
    { productDetail: vi.fn(async () => null) },
  );
  expect(
    screen.getByRole('heading', { name: 'Medication detail is unavailable' }),
  ).toBeVisible();
  expect(globalThis.document.title).toBe(
    'Medication detail unavailable · InterMED · Development',
  );

  cleanup();
  renderPage(ready, {
    productDetail: vi.fn(async () => {
      throw new Error('synthetic detail read failure');
    }),
  });
  expect(
    await screen.findByRole('heading', {
      name: 'Medication detail is temporarily unavailable',
    }),
  ).toBeVisible();
  await waitFor(() =>
    expect(globalThis.document.title).toBe(
      'Medication detail unavailable · InterMED · Development',
    ),
  );
});

it('does not infer authorization from a current catalogue entry', async () => {
  const item = detail();
  renderPage(ready, {
    productDetail: async () => ({
      ...item,
      product: {
        ...item.product,
        status: 'active',
        authorizationStatus: unknownField('source-marked-unknown'),
      },
    }),
  });
  const label = await screen.findByText('Authorization status');
  expect(label.nextElementSibling).toHaveTextContent('Not provided by source');
  expect(screen.getByText('Present in active dataset')).toBeVisible();
});

it('orders clinical summary, composition, and regulatory documents ahead of metadata sections', async () => {
  renderPage(ready, { productDetail: vi.fn(async () => detail()) });

  expect(
    await screen.findByRole('heading', { name: 'Fictivol detail' }),
  ).toBeVisible();
  const sectionHeadings = screen
    .getAllByRole('heading', { level: 2 })
    .map((heading) => heading.textContent);
  expect(sectionHeadings).toEqual([
    'Clinical summary',
    'Composition',
    'Regulatory documents',
    'Identification',
    'ATC codes',
    'Manufacturers and marketing authorization holder',
    'Source and dataset provenance',
  ]);

  const summary = screen.getByRole('region', { name: 'Clinical summary' });
  const jumpLink = within(summary).getByRole('link', {
    name: 'Jump to regulatory documents (2)',
  });
  expect(jumpLink).toHaveAttribute('href', '#medication-documents-title');
  expect(jumpLink).toHaveAttribute('tabindex', '0');
});

it('reserves the favorite toggle slot with a disabled placeholder until storage resolves', async () => {
  let resolveFavorite: ((value: boolean) => void) | undefined;
  const isFavorite = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        resolveFavorite = resolve;
      }),
  );
  const service = emptyPreferences({ isFavorite });
  renderPage(
    ready,
    { productDetail: vi.fn(async () => detail()) },
    undefined,
    service,
  );

  const placeholder = await screen.findByRole('button', {
    name: 'Loading favorite',
  });
  expect(placeholder).toBeDisabled();
  expect(placeholder).toHaveClass('favorite-toggle');
  expect(placeholder).not.toHaveAttribute('aria-pressed');
  await waitFor(() => expect(isFavorite).toHaveBeenCalledTimes(1));

  await act(async () => {
    resolveFavorite?.(true);
  });

  const activeToggle = await screen.findByRole('button', { name: 'Favorite' });
  expect(activeToggle).toBeEnabled();
  expect(activeToggle).toHaveClass('favorite-toggle');
  expect(activeToggle).toHaveAttribute('aria-pressed', 'true');
});

it('places document links above audit metadata and omits duplicate heading fields', async () => {
  renderPage(ready, { productDetail: vi.fn(async () => detail()) });

  expect(
    await screen.findByRole('heading', { name: 'Fictivol detail' }),
  ).toBeVisible();
  const documents = screen.getByRole('region', {
    name: 'Regulatory documents',
  });
  const rcpLink = within(documents).getByRole('link', {
    name: 'Open source document in a new tab: RCP — Fictional RCP reference',
  });
  const languageLabel = within(documents).getAllByText('Language')[0]!;
  expect(
    rcpLink.compareDocumentPosition(languageLabel) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();

  expect(screen.queryByText('Commercial name')).not.toBeInTheDocument();
  expect(screen.queryByText('Source ingredient text')).not.toBeInTheDocument();
  expect(within(documents).queryByText('Type')).not.toBeInTheDocument();
  expect(within(documents).queryByText('Title')).not.toBeInTheDocument();
});
