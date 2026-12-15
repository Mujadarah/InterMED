// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import {
  MISSING,
  presentField,
  type DatasetStateSource,
  type DatasetUpdateState,
  type GenerationReader,
  type LocalDatasetGeneration,
  type MedicationProductDetail,
  type MedicationProductId,
  type MedicationSearchRecord,
} from '@intermed/domain';
import {
  datasetVersionId,
  emptyCatalogue,
  ingredient,
  join,
  product as makeProduct,
  sourceId,
} from '../../../../tests/domain/builders';
import type { PreviewStore } from '../application/services';
import InteractionsPage from './InteractionsPage';

afterEach(cleanup);

const syntheticGeneration: LocalDatasetGeneration = {
  generationId: datasetVersionId,
  dataset: 'synthetic-medication-catalogue',
  version: 'synthetic-1',
  schemaVersion: 'medication-catalogue-1',
  sourceIds: [sourceId],
  publishedAt: '2026-10-01T00:00:00.000Z',
  importedAt: '2026-10-06T00:00:00Z',
  downloadedAt: '2026-10-06T07:30:00.000Z',
  checksum: 'SYNTHETIC-CHECKSUM-NOT-A-REAL-DIGEST',
  coverage: 'Synthetic development fixture. Not for clinical use.',
  recordCounts: { products: 4 },
  synthetic: true,
};

const datasetVersion = emptyCatalogue().datasetVersions[0]!;
const fictivolinum = ingredient('AI-FICTIVOLINUM', 'Fictivolinum');
const placebexium = ingredient('AI-PLACEBEXIUM', 'Placebexium');

const productFictivol = {
  ...makeProduct('SP-FICTIVOL-10', 'Fictivol'),
  strengthText: presentField('10 mg'),
  route: presentField('oral-fictional'),
};
const productAmbiguousA = {
  ...makeProduct('SP-DUP-A', 'Placebex'),
  strengthText: presentField('25 mg'),
  route: presentField('oral-fictional'),
};
const productAmbiguousB = {
  ...makeProduct('SP-DUP-B', 'Placebex'),
  strengthText: presentField('50 mg'),
  route: presentField('topical-fictional'),
};
const productIdenticalClone = {
  ...makeProduct('SP-DUP-C', 'Placebex'),
  strengthText: presentField('50 mg'),
  route: presentField('topical-fictional'),
};

const searchRecordsFixture: readonly MedicationSearchRecord[] = [
  {
    product: productFictivol,
    ingredientNames: ['Fictivolinum'],
    atcCodes: [],
    dosageFormName: 'fictional tablet',
    manufacturerNames: [],
  },
  {
    product: productAmbiguousA,
    ingredientNames: ['Placebexium'],
    atcCodes: [],
    dosageFormName: 'fictional tablet',
    manufacturerNames: [],
  },
  {
    product: productAmbiguousB,
    ingredientNames: ['Placebexium'],
    atcCodes: [],
    dosageFormName: 'fictional gel',
    manufacturerNames: [],
  },
  {
    product: productIdenticalClone,
    ingredientNames: ['Placebexium'],
    atcCodes: [],
    dosageFormName: 'fictional gel',
    manufacturerNames: [],
  },
];

function detailFor(
  product: typeof productFictivol,
  active: typeof fictivolinum,
  joinKey: string,
): MedicationProductDetail {
  return {
    generation: syntheticGeneration,
    datasetVersion,
    product,
    ingredients: [
      {
        medicationIngredient: join(joinKey, product.id, active.preferredName, {
          ingredientId: presentField(active.id),
          mappingStatus: 'confirmed',
        }),
        activeIngredient: active,
      },
    ],
    atcCodes: [],
    dosageForm: null,
    manufacturers: [],
    marketingAuthorizationHolder: null,
    regulatoryDocuments: [],
    dataSource: null,
  };
}

const detailsById = new Map<MedicationProductId, MedicationProductDetail>([
  [productFictivol.id, detailFor(productFictivol, fictivolinum, 'MI-1')],
  [productAmbiguousA.id, detailFor(productAmbiguousA, placebexium, 'MI-2')],
  [productAmbiguousB.id, detailFor(productAmbiguousB, placebexium, 'MI-3')],
  [
    productIdenticalClone.id,
    detailFor(productIdenticalClone, placebexium, 'MI-4'),
  ],
]);

function makeHarness(
  records: readonly MedicationSearchRecord[] = searchRecordsFixture,
) {
  let readyState: DatasetUpdateState = {
    status: 'ready',
    generation: syntheticGeneration,
  };
  const dataset: DatasetStateSource = {
    getState: () => readyState,
    subscribe: () => () => {},
  };
  const productDetail = vi.fn(
    async (id: MedicationProductId) => detailsById.get(id) ?? null,
  );
  const searchRecords = vi.fn(async () => records);
  const release = vi.fn();
  const makeReader = (): GenerationReader => ({
    generationId: syntheticGeneration.generationId,
    generation: syntheticGeneration,
    product: vi.fn(async () => null),
    ingredient: vi.fn(async () => null),
    productIngredients: vi.fn(async () => []),
    productDetail,
    productsByNamePrefix: vi.fn(async () => []),
    ingredientsByDciPrefix: vi.fn(async () => []),
    productsByAtcCode: vi.fn(async () => []),
    productIds: vi.fn(async () => []),
    searchRecords,
    searchIndexEntries: vi.fn(async () => []),
    searchRecordsByIds: vi.fn(async () => []),
    release,
  });
  const preview: PreviewStore = {
    load: vi.fn(async () => {}),
    openReader: vi.fn(async () => makeReader()),
  };
  let selection: readonly MedicationProductId[] = [];
  let rerenderPage = () => {};
  const setSelection = vi.fn((next: readonly MedicationProductId[]) => {
    selection = next;
    rerenderPage();
  });
  const ui = () => (
    <MemoryRouter initialEntries={['/interactions']}>
      <InteractionsPage
        preview={preview}
        dataset={dataset}
        selection={selection}
        setSelection={setSelection}
      />
    </MemoryRouter>
  );
  const view = render(ui());
  rerenderPage = () => view.rerender(ui());
  return {
    view,
    setSynthetic: (synthetic: boolean) => {
      readyState = {
        status: 'ready',
        generation: { ...syntheticGeneration, synthetic },
      };
      rerenderPage();
    },
    preview,
    setSelection,
    productDetail,
    searchRecords,
    release,
  };
}

it('disambiguates duplicate and colliding synthetic products without fabricating missing fields', async () => {
  const user = userEvent.setup();
  const minimalProduct = {
    ...makeProduct('SP-MINIMAL', 'Fictivol'),
    strengthText: MISSING,
    route: MISSING,
  };
  makeHarness([
    ...searchRecordsFixture,
    {
      product: minimalProduct,
      ingredientNames: ['Fictivolinum'],
      atcCodes: [],
      dosageFormName: null,
      manufacturerNames: [],
    },
  ]);

  const input = screen.getByRole('combobox', {
    name: /Search fictional products/i,
  });
  await user.type(input, 'Placebex');

  const options = await screen.findAllByRole('option');
  expect(options).toHaveLength(3);
  expect(options[0]).toHaveTextContent('25 mg');
  expect(options[0]).toHaveTextContent('fictional tablet');
  expect(options[0]).toHaveTextContent('oral-fictional');
  expect(options[1]).toHaveTextContent('50 mg');
  expect(options[1]).toHaveTextContent('fictional gel');
  expect(options[1]).toHaveTextContent('SP-DUP-B');
  expect(options[2]).toHaveTextContent('SP-DUP-C');
});

it('never auto-selects a single match or triggers assessment on typing, searching, or Enter on an unselected input', async () => {
  const user = userEvent.setup();
  const { setSelection, productDetail } = makeHarness();

  const input = screen.getByRole('combobox', {
    name: /Search fictional products/i,
  });
  await user.type(input, 'Fictivol');

  const options = await screen.findAllByRole('option');
  expect(options).toHaveLength(1);
  expect(options[0]).toHaveAttribute('aria-selected', 'false');

  await user.keyboard('{Enter}');
  expect(screen.getByText('No products selected.')).toBeVisible();
  expect(setSelection).not.toHaveBeenCalled();
  expect(productDetail).not.toHaveBeenCalled();
  expect(screen.queryByText('Ingredient pairs')).not.toBeInTheDocument();
});

it('supports keyboard selection without accidental assessment and runs evaluation only on explicit check action', async () => {
  const user = userEvent.setup();
  const { setSelection, productDetail } = makeHarness();

  const input = screen.getByRole('combobox', {
    name: /Search fictional products/i,
  });
  await user.type(input, 'Fictivol');
  await screen.findAllByRole('option');

  await user.keyboard('{ArrowDown}{Enter}');
  expect(screen.getByRole('button', { name: 'Remove Fictivol' })).toBeVisible();
  expect(setSelection).not.toHaveBeenCalled();
  expect(productDetail).not.toHaveBeenCalled();

  await user.type(input, 'Placebex');
  await screen.findAllByRole('option');
  await user.keyboard('{ArrowDown}{Enter}');
  expect(screen.getByRole('button', { name: 'Remove Placebex' })).toBeVisible();
  expect(setSelection).not.toHaveBeenCalled();
  expect(productDetail).not.toHaveBeenCalled();

  await user.click(
    screen.getByRole('button', { name: 'Check selected examples' }),
  );
  expect(setSelection).toHaveBeenCalledWith([
    productFictivol.id,
    productAmbiguousA.id,
  ]);
  await waitFor(() => {
    expect(screen.getByText('Ingredient pairs')).toBeVisible();
  });
  expect(productDetail).toHaveBeenCalledTimes(2);
});

it('supports replacing, removing, and clearing selected products without accidental assessment', async () => {
  const user = userEvent.setup();
  const { setSelection, productDetail } = makeHarness();

  const input = screen.getByRole('combobox', {
    name: /Search fictional products/i,
  });
  await user.type(input, 'Fictivol');
  await screen.findAllByRole('option');
  await user.keyboard('{ArrowDown}{Enter}');

  await user.click(screen.getByRole('button', { name: 'Replace Fictivol' }));
  expect(screen.getByText(/Replacing Fictivol/i)).toBeVisible();
  await user.type(input, 'Placebex');
  const options = await screen.findAllByRole('option');
  await user.click(options[1]!);

  expect(
    screen.queryByRole('button', { name: 'Remove Fictivol' }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Remove Placebex' })).toBeVisible();
  expect(setSelection).not.toHaveBeenCalled();
  expect(productDetail).not.toHaveBeenCalled();

  await user.click(screen.getByRole('button', { name: 'Remove Placebex' }));
  expect(screen.getByText('No products selected.')).toBeVisible();

  await user.type(input, 'Fictivol');
  await screen.findAllByRole('option');
  await user.keyboard('{ArrowDown}{Enter}');
  await user.click(screen.getByRole('button', { name: 'Clear selection' }));
  expect(screen.getByText('No products selected.')).toBeVisible();
  expect(setSelection).toHaveBeenCalledWith([]);
  expect(productDetail).not.toHaveBeenCalled();
});

it('rejects non-synthetic readers, releases the reader, and shows an alert without selecting', async () => {
  const user = userEvent.setup();
  const readyState: DatasetUpdateState = {
    status: 'ready',
    generation: syntheticGeneration,
  };
  const dataset: DatasetStateSource = {
    getState: () => readyState,
    subscribe: () => () => {},
  };
  const release = vi.fn();
  const nonSyntheticReader: GenerationReader = {
    generationId: syntheticGeneration.generationId,
    generation: { ...syntheticGeneration, synthetic: false },
    product: vi.fn(async () => null),
    ingredient: vi.fn(async () => null),
    productIngredients: vi.fn(async () => []),
    productDetail: vi.fn(async () => null),
    productsByNamePrefix: vi.fn(async () => []),
    ingredientsByDciPrefix: vi.fn(async () => []),
    productsByAtcCode: vi.fn(async () => []),
    productIds: vi.fn(async () => []),
    searchRecords: vi.fn(async () => searchRecordsFixture),
    searchIndexEntries: vi.fn(async () => []),
    searchRecordsByIds: vi.fn(async () => []),
    release,
  };
  const openReader = vi.fn(async () => nonSyntheticReader);
  const preview: PreviewStore = {
    load: vi.fn(async () => {}),
    openReader,
  };

  render(
    <MemoryRouter initialEntries={['/interactions']}>
      <InteractionsPage
        preview={preview}
        dataset={dataset}
        selection={[]}
        setSelection={vi.fn()}
      />
    </MemoryRouter>,
  );

  const input = screen.getByRole('combobox', {
    name: /Search fictional products/i,
  });
  await user.type(input, 'Fictivol');
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Fictional product list could not be loaded.',
  );
  expect(release).toHaveBeenCalled();
  expect(release).toHaveBeenCalledTimes(openReader.mock.calls.length);
  expect(screen.queryByRole('option')).not.toBeInTheDocument();
});

it('closes results on Escape, supports Clear search, and preserves the two mounted polite status regions', async () => {
  const user = userEvent.setup();
  makeHarness();

  const statusNodes = screen.getAllByRole('status');
  expect(statusNodes).toHaveLength(2);
  const input = screen.getByRole('combobox', {
    name: /Search fictional products/i,
  });

  await user.type(input, 'Fictivol');
  await screen.findAllByRole('option');
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  expect(input).toHaveValue('Fictivol');

  await user.click(screen.getByRole('button', { name: 'Clear search' }));
  expect(input).toHaveValue('');
  expect(screen.getAllByRole('status')).toEqual(statusNodes);
});

it.each([
  ['Fictivol', '1 matching fictional product.'],
  ['Absent', 'No matching fictional products.'],
])(
  'announces the first async search for %s without selecting',
  async (query, announcement) => {
    const { searchRecords, setSelection } = makeHarness();
    const user = userEvent.setup();
    const liveRegion = screen.getAllByRole('status')[0]!;
    let complete!: (value: readonly MedicationSearchRecord[]) => void;
    searchRecords.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    await user.type(screen.getByRole('combobox'), query);
    expect(liveRegion).toBeEmptyDOMElement();
    await act(async () => complete(searchRecordsFixture));
    expect(liveRegion).toHaveTextContent(announcement);
    expect(setSelection).not.toHaveBeenCalled();
  },
);

it('discards staged edits and stale search completion when switching off and back to synthetic', async () => {
  const user = userEvent.setup();
  const { searchRecords, setSynthetic, setSelection } = makeHarness();
  let complete!: (value: readonly MedicationSearchRecord[]) => void;
  searchRecords.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  await user.type(screen.getByRole('combobox'), 'Placebex');
  act(() => setSynthetic(false));
  act(() => setSynthetic(true));
  await user.type(screen.getByRole('combobox'), 'Fictivol');
  await user.click(await screen.findByRole('option'));
  await act(async () => complete(searchRecordsFixture));
  expect(screen.getAllByRole('status')[0]).toHaveTextContent(
    'Selected Fictivol.',
  );
  act(() => setSynthetic(false));
  act(() => setSynthetic(true));
  expect(screen.getByText('No products selected.')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'Check selected examples' }),
  ).not.toBeInTheDocument();
  expect(setSelection).not.toHaveBeenCalled();
});

it('gives distinct replace and remove actions to selected products with the same name', async () => {
  const user = userEvent.setup();
  makeHarness();
  await user.type(screen.getByRole('combobox'), 'Placebex');
  await user.click((await screen.findAllByRole('option'))[0]!);
  await user.type(screen.getByRole('combobox'), 'Placebex');
  await user.click((await screen.findAllByRole('option'))[1]!);
  for (const verb of ['Replace', 'Remove']) {
    expect(
      screen.getByRole('button', {
        name: new RegExp(verb + ' Placebex.*25 mg.*Selected product 1'),
      }),
    ).toBeVisible();
    expect(
      screen.getByRole('button', {
        name: new RegExp(verb + ' Placebex.*50 mg.*Selected product 2'),
      }),
    ).toBeVisible();
  }
});
