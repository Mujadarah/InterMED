import type { MedicationSearchMatch } from '@intermed/domain';

const NOT_PROVIDED = 'Not provided by source';

export type PromotedFieldKey =
  | 'pack'
  | 'route'
  | 'manufacturer'
  | 'authorization'
  | 'cim'
  | 'catalogueStatus';

export interface PromotedField {
  readonly key: PromotedFieldKey;
  readonly label: string;
  readonly value: string;
}

export interface DisambiguatedSearchResult {
  readonly match: MedicationSearchMatch;
  readonly ingredients: string;
  readonly strength: string;
  readonly dosageForm: string;
  readonly route: string;
  readonly authorization: string;
  readonly manufacturer: string;
  readonly pack: string;
  readonly cim: string;
  readonly catalogueStatus: string;
  readonly sourceProductIdSuffix: string | null;
  readonly productIdSuffix: string | null;
  readonly summary: string | null;
  readonly warning: string | null;
  readonly meta: string | null;
  readonly promotedFields: readonly PromotedField[];
  readonly ariaLabel: string;
}

const isPresent = (value: string) => value !== NOT_PROVIDED;

const fieldValue = (field: {
  readonly status: string;
  readonly value?: string;
}) =>
  field.status === 'present' && field.value?.trim()
    ? field.value.trim()
    : NOT_PROVIDED;

const SECONDARY_FIELDS: readonly [PromotedFieldKey, string][] = [
  ['pack', 'Pack'],
  ['route', 'Route'],
  ['manufacturer', 'Manufacturer'],
  ['authorization', 'Authorization status'],
  ['cim', 'CIM'],
  ['catalogueStatus', 'Catalogue record status'],
];

const keyOf = (...parts: unknown[]) => JSON.stringify(parts);

const STATUS_LABELS = {
  active: 'Present in local dataset',
  removed: 'Removed from dataset',
  unresolved: 'Unresolved product record',
} as const;

const cleanNames = (values: readonly string[]) =>
  values.map((v) => v.trim()).filter(Boolean);

/** Prepare source-faithful compact candidate summaries and resolve visible collisions. */
export function createDisambiguatedSearchResults(
  matches: readonly MedicationSearchMatch[],
  query = '',
): readonly DisambiguatedSearchResult[] {
  const normalizedQuery = query.trim().toLowerCase();
  const rows = matches.map((match) => {
    const { product, ingredientNames, dosageFormName, manufacturerNames } =
      match.record;
    const dci = product.originalDciText;
    const sourceNames = cleanNames(ingredientNames);
    const names = sourceNames.length
      ? sourceNames
      : dci.status === 'present' && dci.value.trim()
        ? [dci.value.trim()]
        : [];
    const manufacturers = cleanNames(manufacturerNames);

    return {
      match,
      ingredients: names.length ? names.sort().join(', ') : NOT_PROVIDED,
      strength: fieldValue(product.strengthText),
      dosageForm: dosageFormName?.trim() || NOT_PROVIDED,
      route: fieldValue(product.route),
      authorization: fieldValue(product.authorizationStatus),
      manufacturer: manufacturers.length
        ? manufacturers.join(', ')
        : NOT_PROVIDED,
      pack: fieldValue(product.presentationOrPackDescription),
      cim: fieldValue(product.cim),
      catalogueStatus: STATUS_LABELS[product.status],
      sourceProductIdSuffix: null as string | null,
      productIdSuffix: null as string | null,
      summary: null as string | null,
      warning: null as string | null,
      meta: null as string | null,
      promotedFields: [] as PromotedField[],
      ariaLabel: '',
    };
  });

  type Row = (typeof rows)[number];
  const productOf = (r: Row) => r.match.record.product;
  const collide = (
    keyFor: (r: Row) => string,
    apply: (group: Row[]) => void,
  ) => {
    const groups = new Map<string, Row[]>();
    for (const row of rows) {
      const key = keyFor(row);
      const group = groups.get(key);
      if (group) group.push(row);
      else groups.set(key, [row]);
    }
    for (const group of groups.values()) {
      if (group.length > 1) apply(group);
    }
  };

  const summaryKey = (r: Row) => {
    const product = productOf(r);
    return keyOf(
      product.commercialName,
      r.ingredients,
      r.strength,
      r.dosageForm,
      r.manufacturer,
      product.status !== 'active' && r.catalogueStatus,
    );
  };

  collide(summaryKey, (group) => {
    for (const [key, label] of SECONDARY_FIELDS) {
      if (group.some((item) => item[key] !== group[0]![key])) {
        for (const row of group) {
          row.promotedFields.push({ key, label, value: row[key] });
        }
      }
    }
  });

  for (const row of rows) {
    if (
      normalizedQuery &&
      isPresent(row.cim) &&
      row.cim.toLowerCase().includes(normalizedQuery) &&
      !row.promotedFields.some((f) => f.key === 'cim')
    ) {
      row.promotedFields.push({ key: 'cim', label: 'CIM', value: row.cim });
    }
  }

  const promotedKey = (r: Row) =>
    keyOf(
      summaryKey(r),
      r.promotedFields.map((f) => f.value),
    );
  collide(promotedKey, (group) => {
    for (const row of group) {
      row.sourceProductIdSuffix = productOf(row).sourceProductId;
    }
  });
  collide(
    (r) => keyOf(promotedKey(r), r.sourceProductIdSuffix),
    (group) => {
      for (const row of group) {
        row.productIdSuffix = productOf(row).id;
      }
    },
  );

  for (const row of rows) {
    const primary: string[] = [];
    const missing: string[] = [];
    for (const [value, label] of [
      [row.ingredients, 'active ingredient'],
      [row.strength, 'strength'],
      [row.dosageForm, 'dosage form'],
    ] as const) {
      (isPresent(value) ? primary : missing).push(
        isPresent(value) ? value : label,
      );
    }

    if (missing.length) {
      const last = missing.pop()!;
      const text = missing.length
        ? `${missing.join(', ')}${missing.length > 1 ? ',' : ''} and ${last}`
        : last;
      row.warning = `${text[0]!.toUpperCase()}${text.slice(1)}: ${NOT_PROVIDED}`;
    }

    const missingSecondary = SECONDARY_FIELDS.filter(
      ([key]) =>
        !isPresent(row[key]) && !row.promotedFields.some((f) => f.key === key),
    ).length;

    const promotedTexts = [
      ...row.promotedFields.map((f) => `${f.label}: ${f.value}`),
      row.sourceProductIdSuffix &&
        `Source product ID: ${row.sourceProductIdSuffix}`,
      row.productIdSuffix && `Product ID: ${row.productIdSuffix}`,
    ].filter(Boolean) as string[];

    const metaParts = [
      isPresent(row.manufacturer) && row.manufacturer,
      ...promotedTexts,
      missingSecondary > 0 &&
        `${missingSecondary} source field${missingSecondary === 1 ? '' : 's'}${
          row.warning ? ' not provided' : `: ${NOT_PROVIDED}`
        } · Full details on product page`,
    ].filter(Boolean) as string[];

    const product = productOf(row);
    row.summary = primary.length ? primary.join(' · ') : null;
    row.meta = metaParts.length ? metaParts.join(' · ') : null;
    row.ariaLabel = `${[
      `Open ${product.commercialName}`,
      product.status !== 'active' && row.catalogueStatus,
      primary.length && primary.join(', '),
      row.warning,
      isPresent(row.manufacturer) && row.manufacturer,
      ...promotedTexts,
    ]
      .filter(Boolean)
      .join('. ')}.`;
  }

  return rows;
}
