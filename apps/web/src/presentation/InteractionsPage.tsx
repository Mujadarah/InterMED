import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { Link } from 'react-router';
import {
  type DatasetStateSource,
  type MedicationProductId,
  type MedicationSearchRecord,
} from '@intermed/domain';
import {
  checkerSource,
  checkInteractions,
} from '../application/interaction-checker';
import type { PreviewStore } from '../application/services';
import {
  buildInteractionPairCards,
  recordHasDetails,
  type CitationView,
  type InteractionPairCardModel,
  type InteractionRecordView,
  type InteractionResultData,
} from './interaction-cards';
import {
  applyPickerSelection,
  buildSelectedProductSummaries,
  formatCandidateMeta,
  type SelectedProductSummary,
} from './interaction-picker';
import { InteractionMedicationPicker } from './InteractionMedicationPicker';
import './interactions.css';
import { useRouteHeadingFocus } from './route-focus';

type Result = InteractionResultData;

function hasIncompleteCoverage(evaluation: Result['evaluation']) {
  return (
    !evaluation.coverageComplete || !evaluation.evaluatedPairCoverage.length
  );
}

function formatCitation(citation: CitationView): string {
  return [
    citation.title,
    citation.organization,
    citation.publicationDate,
    citation.urlOrDoi,
    citation.sourceVersion,
    citation.reviewStatus,
  ]
    .filter((part): part is string => Boolean(part))
    .join(' · ');
}

function RecordEvidenceDetails({ record }: { record: InteractionRecordView }) {
  const sourceLabelId = useId();
  return (
    <div role="group" aria-labelledby={sourceLabelId}>
      <p id={sourceLabelId} className="interaction-source-tag">
        Source: {record.sourceId.replaceAll('\u001f', ' / ')} ·{' '}
        {record.sourceVersion}
      </p>
      <dl className="detail-list detail-list-compact">
        {record.evidenceQuality && (
          <div>
            <dt>Evidence quality</dt>
            <dd>{record.evidenceQuality}</dd>
          </div>
        )}
        {record.mechanism && (
          <div>
            <dt>Mechanism</dt>
            <dd>{record.mechanism}</dd>
          </div>
        )}
        {record.clinicalEffect && (
          <div>
            <dt>Consequence</dt>
            <dd>{record.clinicalEffect}</dd>
          </div>
        )}
        {record.citations.length > 0 && (
          <div>
            <dt>Citations</dt>
            <dd>
              <ul className="interaction-citations">
                {record.citations.map((citation) => (
                  <li key={citation.id}>{formatCitation(citation)}</li>
                ))}
              </ul>
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}

function InteractionResultCard({ card }: { card: InteractionPairCardModel }) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  return (
    <li>
      <article
        className={`interaction-card interaction-card--${card.state}`}
        data-interaction-state={card.state}
      >
        <div className="interaction-card-header">
          <h3>{card.pairLabel}</h3>
          <span
            className={`interaction-state-badge interaction-state-badge--${card.state}`}
          >
            {card.stateLabel}
          </span>
        </div>
        {card.routeLabel && (
          <p className="interaction-card-route">Route: {card.routeLabel}</p>
        )}
        {card.records.map((record) => (
          <div className="interaction-record-summary" key={record.id}>
            {record.severity ? (
              <p className="interaction-severity-line">
                Severity: {record.severity}{' '}
                <span className="interaction-source-tag">
                  · {record.sourceVersion}
                </span>
              </p>
            ) : (
              record.clinicalEffect && (
                <p className="interaction-source-tag">{record.sourceVersion}</p>
              )
            )}
            {record.clinicalEffect && (
              <p className="interaction-consequence">{record.clinicalEffect}</p>
            )}
          </div>
        ))}
        {card.disagreement && (
          <p role="alert" className="interaction-disagreement-note">
            Conflicting source terms for {card.pairLabel}.{' '}
            {card.disagreement.terms
              .map((term) =>
                [term.sourceId, term.sourceVersion, term.severity].join(' · '),
              )
              .join(' / ')}
          </p>
        )}
        {card.hasDetails && (
          <>
            <button
              type="button"
              className="interaction-details-toggle"
              aria-expanded={expanded}
              aria-controls={panelId}
              aria-label={`${expanded ? 'Hide' : 'Show'} evidence details for ${card.pairLabel}`}
              onClick={() => setExpanded((open) => !open)}
            >
              {expanded ? 'Hide evidence details' : 'Evidence details'}
            </button>
            <div
              id={panelId}
              className="interaction-details-panel"
              hidden={!expanded}
            >
              {card.records.filter(recordHasDetails).map((record) => (
                <RecordEvidenceDetails key={record.id} record={record} />
              ))}
            </div>
          </>
        )}
      </article>
    </li>
  );
}

function SelectedProductRow({
  item,
  position,
  onReplace,
  onRemove,
}: {
  item: SelectedProductSummary;
  position?: number | undefined;
  onReplace: (id: MedicationProductId) => void;
  onRemove: (id: MedicationProductId) => void;
}) {
  const metaParts = formatCandidateMeta(item);
  const label =
    position === undefined
      ? undefined
      : [
          item.commercialName,
          ...metaParts,
          item.disambiguator,
          `Selected product ${position}`,
        ]
          .filter(Boolean)
          .join(', ');
  return (
    <li className="interaction-selected-item">
      <div className="interaction-selected-copy">
        <span className="interaction-selected-name">{item.commercialName}</span>
        {metaParts.length > 0 && (
          <p className="interaction-selected-meta">{metaParts.join(' · ')}</p>
        )}
        {item.disambiguator && (
          <p className="interaction-selected-meta">ID: {item.disambiguator}</p>
        )}
      </div>
      <div className="interaction-selected-actions">
        <button
          type="button"
          className="interaction-secondary-button"
          aria-label={label ? `Replace ${label}` : undefined}
          onClick={() => onReplace(item.productId)}
        >
          Replace {item.commercialName}
        </button>
        <button
          type="button"
          aria-label={label ? `Remove ${label}` : undefined}
          onClick={() => onRemove(item.productId)}
        >
          Remove {item.commercialName}
        </button>
      </div>
    </li>
  );
}

interface SelectedProductsSectionProps {
  readonly generationId: string;
  readonly openReader: PreviewStore['openReader'];
  readonly activeIds: readonly MedicationProductId[];
  readonly summaries: readonly SelectedProductSummary[];
  readonly replacingProduct: SelectedProductSummary | null;
  readonly hasPendingChanges: boolean;
  readonly checking: boolean;
  readonly pickerInputRef: RefObject<HTMLInputElement | null>;
  readonly current: { data: Result | null } | null;
  readonly onRecordsLoaded: (
    records: readonly MedicationSearchRecord[],
  ) => void;
  readonly onPickProduct: (record: MedicationSearchRecord) => void;
  readonly onStartReplace: (id: MedicationProductId) => void;
  readonly onCancelReplace: () => void;
  readonly onRemove: (id: MedicationProductId) => void;
  readonly onClear: () => void;
  readonly onCheckSelected: () => void;
  readonly onStatusChange: (message: string) => void;
}

function SelectedProductsSection({
  generationId,
  openReader,
  activeIds,
  summaries,
  replacingProduct,
  hasPendingChanges,
  checking,
  pickerInputRef,
  current,
  onRecordsLoaded,
  onPickProduct,
  onStartReplace,
  onCancelReplace,
  onRemove,
  onClear,
  onCheckSelected,
  onStatusChange,
}: SelectedProductsSectionProps) {
  return (
    <>
      <InteractionMedicationPicker
        key={generationId}
        generationId={generationId}
        openReader={openReader}
        selectedIds={activeIds}
        replacingProduct={replacingProduct}
        inputRef={pickerInputRef}
        onCancelReplace={onCancelReplace}
        onRecordsLoaded={onRecordsLoaded}
        onPickProduct={onPickProduct}
        onStatusChange={onStatusChange}
      />
      <Link to="/search" tabIndex={0}>
        Find a fictional product to add from its details
      </Link>
      <h2>Selected products</h2>
      {!activeIds.length && <p>No products selected.</p>}
      {activeIds.length > 0 && (
        <div className="interaction-picker-actions">
          {hasPendingChanges && (
            <button type="button" disabled={checking} onClick={onCheckSelected}>
              Check selected examples
            </button>
          )}
          <button type="button" onClick={onClear}>
            Clear selection
          </button>
        </div>
      )}
      {hasPendingChanges && activeIds.length > 0 && (
        <p className="interaction-picker-hint">
          Selection updated. Choose Check selected examples to run the fictional
          interaction check.
        </p>
      )}
      {current && !current.data && (
        <p role="alert" className="search-error">
          Not evaluated. Clear the selection and check the local dataset.
        </p>
      )}
      {summaries.length > 0 &&
        (hasPendingChanges || Boolean(current?.data)) && (
          <ul className="interaction-selected-list">
            {summaries.map((item, index) => (
              <SelectedProductRow
                key={item.productId}
                item={item}
                position={
                  summaries.some(
                    (other) =>
                      other !== item &&
                      other.commercialName === item.commercialName,
                  )
                    ? index + 1
                    : undefined
                }
                onReplace={onStartReplace}
                onRemove={onRemove}
              />
            ))}
          </ul>
        )}
      {!hasPendingChanges && current?.data && (
        <EvaluationContent data={current.data} includeCoverageStatus={false} />
      )}
    </>
  );
}

interface DraftSelection {
  readonly forSelectionKey: string;
  readonly ids: readonly MedicationProductId[];
}

function useInteractionEvaluation(
  preview: PreviewStore,
  generationId: string | null,
  selection: readonly MedicationProductId[],
) {
  const [result, setResult] = useState<{
    generationId: string;
    ids: readonly MedicationProductId[];
    data: Result | null;
  } | null>(null);

  useEffect(() => {
    if (!generationId || !selection.length) return;
    let active = true;
    void checkInteractions(preview.openReader, generationId, selection).then(
      (data) => {
        if (active) setResult({ generationId, ids: selection, data });
      },
      () => {
        if (active) setResult({ generationId, ids: selection, data: null });
      },
    );
    return () => {
      active = false;
    };
  }, [preview, generationId, selection]);

  const current =
    result?.ids === selection && result.generationId === generationId
      ? result
      : null;
  const checking = Boolean(generationId && selection.length > 0 && !current);
  const coverageEvaluation =
    generationId && selection.length > 0
      ? (current?.data?.evaluation ?? null)
      : null;
  return { current, checking, coverageEvaluation };
}

function useStagedSelection(
  generationId: string | null,
  selection: readonly MedicationProductId[],
  setSelection: (ids: readonly MedicationProductId[]) => void,
  evaluatedData: Result | null,
  pickerInputRef: RefObject<HTMLInputElement | null>,
) {
  const [draft, setDraft] = useState<DraftSelection | null>(null);
  const [recordsById, setRecordsById] = useState<
    ReadonlyMap<MedicationProductId, MedicationSearchRecord>
  >(() => new Map());
  const [knownSummaries, setKnownSummaries] = useState<
    ReadonlyMap<MedicationProductId, SelectedProductSummary>
  >(() => new Map());
  const [replacingId, setReplacingId] = useState<MedicationProductId | null>(
    null,
  );
  const [pickerStatus, setPickerStatus] = useState('');
  const [stagedGeneration, setStagedGeneration] = useState(generationId);
  if (stagedGeneration !== generationId) {
    setStagedGeneration(generationId);
    setDraft(null);
    setRecordsById(new Map());
    setKnownSummaries(new Map());
    setReplacingId(null);
    setPickerStatus('');
  }
  const selectionKey = selection.join('|');
  const hasPendingChanges =
    draft !== null && draft.forSelectionKey === selectionKey;
  const activeIds = hasPendingChanges ? draft.ids : selection;

  const summaries = useMemo(
    () =>
      buildSelectedProductSummaries(
        activeIds,
        recordsById,
        knownSummaries,
        evaluatedData,
      ),
    [activeIds, recordsById, knownSummaries, evaluatedData],
  );
  const replacingProduct = useMemo(
    () => summaries.find((item) => item.productId === replacingId) ?? null,
    [summaries, replacingId],
  );

  function commitDraft(nextIds: readonly MedicationProductId[]) {
    if (summaries.length) {
      setKnownSummaries((prev) => {
        const next = new Map(prev);
        for (const item of summaries) next.set(item.productId, item);
        return next;
      });
    }
    setDraft({ forSelectionKey: '', ids: nextIds });
    if (selection.length > 0) setSelection([]);
  }

  return {
    activeIds,
    summaries,
    replacingProduct,
    hasPendingChanges,
    pickerStatus,
    setPickerStatus,
    onRecordsLoaded: (records: readonly MedicationSearchRecord[]) =>
      setRecordsById(
        new Map(records.map((record) => [record.product.id, record])),
      ),
    onPickProduct: (record: MedicationSearchRecord) => {
      setRecordsById((prev) => new Map(prev).set(record.product.id, record));
      const nextIds = applyPickerSelection(
        activeIds,
        record.product.id,
        replacingId,
      );
      setReplacingId(null);
      commitDraft(nextIds);
    },
    onStartReplace: (id: MedicationProductId) => {
      setReplacingId(id);
      pickerInputRef.current?.focus();
    },
    onCancelReplace: () => setReplacingId(null),
    onRemove: (id: MedicationProductId) => {
      if (replacingId === id) setReplacingId(null);
      const nextIds = activeIds.filter((entry) => entry !== id);
      if (nextIds.length === 0) {
        setDraft(null);
        if (selection.length > 0) setSelection([]);
        return;
      }
      commitDraft(nextIds);
    },
    onClear: () => {
      setReplacingId(null);
      setDraft(null);
      setPickerStatus('');
      setSelection([]);
    },
    onCheckSelected: () => {
      setReplacingId(null);
      setDraft(null);
      setPickerStatus('');
      setSelection(activeIds);
    },
  };
}

export default function InteractionsPage({
  preview,
  dataset,
  selection,
  setSelection,
}: {
  preview: PreviewStore;
  dataset: DatasetStateSource;
  selection: readonly MedicationProductId[];
  setSelection: (ids: readonly MedicationProductId[]) => void;
}) {
  useRouteHeadingFocus();
  const state = useSyncExternalStore(dataset.subscribe, dataset.getState);
  const generation = 'generation' in state ? state.generation : null;
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const pickerInputRef = useRef<HTMLInputElement | null>(null);
  const generationId = generation?.synthetic ? generation.generationId : null;
  const { current, checking, coverageEvaluation } = useInteractionEvaluation(
    preview,
    generationId,
    selection,
  );
  const staged = useStagedSelection(
    generationId,
    selection,
    setSelection,
    current?.data ?? null,
    pickerInputRef,
  );

  async function load() {
    setFailed(false);
    setPending(true);
    try {
      await preview.load();
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="interactions-page">
      <h1 tabIndex={-1}>Interaction preview</h1>
      <p role="note" className="detail-note">
        Synthetic fixtures only. No clinical use. Missing records cannot
        establish safety.
      </p>
      <p>
        {checkerSource.providerId} · {checkerSource.sourceVersion} · Offline
      </p>
      {!generation && (
        <button
          type="button"
          disabled={pending || state.status === 'opening'}
          onClick={() => void load()}
        >
          Load fictional examples
        </button>
      )}
      {failed && (
        <p role="alert" className="search-error">
          Examples could not be loaded.
        </p>
      )}
      {generation && !generation.synthetic && (
        <p role="alert" className="search-error">
          Not evaluated. Only synthetic examples are supported.
        </p>
      )}
      {generationId && (
        <SelectedProductsSection
          generationId={generationId}
          openReader={preview.openReader}
          activeIds={staged.activeIds}
          summaries={staged.summaries}
          replacingProduct={staged.replacingProduct}
          hasPendingChanges={staged.hasPendingChanges}
          checking={checking}
          pickerInputRef={pickerInputRef}
          current={current}
          onRecordsLoaded={staged.onRecordsLoaded}
          onPickProduct={staged.onPickProduct}
          onStartReplace={staged.onStartReplace}
          onCancelReplace={staged.onCancelReplace}
          onRemove={staged.onRemove}
          onClear={staged.onClear}
          onCheckSelected={staged.onCheckSelected}
          onStatusChange={staged.setPickerStatus}
        />
      )}
      <div role="status" aria-live="polite">
        {checking ? (
          <p>Checking examples…</p>
        ) : staged.pickerStatus ? (
          <p>{staged.pickerStatus}</p>
        ) : null}
      </div>
      <div role="status" aria-live="polite">
        {coverageEvaluation && hasIncompleteCoverage(coverageEvaluation) && (
          <p>
            Not all inputs or pairs were evaluated.{' '}
            {coverageEvaluation.incompleteReasons.join(', ')}
          </p>
        )}
      </div>
    </section>
  );
}

export function Evaluation({ data }: { data: Result }) {
  return <EvaluationContent data={data} includeCoverageStatus />;
}

function EvaluationContent({
  data,
  includeCoverageStatus,
}: {
  data: Result;
  includeCoverageStatus: boolean;
}) {
  const { evaluation, ingredients } = data;
  const name = (id: Parameters<typeof ingredients.get>[0]) =>
    ingredients.get(id)?.preferredName ?? 'Unresolved ingredient';
  const cards = buildInteractionPairCards(data);
  return (
    <>
      <h2>Ingredient pairs</h2>
      {evaluation.duplicateExposure.map((item) => (
        <p role="alert" className="detail-banner" key={item.ingredientId}>
          Duplicate exposure to {name(item.ingredientId)}
        </p>
      ))}
      {includeCoverageStatus && (
        <div role="status" aria-live="polite">
          {hasIncompleteCoverage(evaluation) && (
            <p>
              Not all inputs or pairs were evaluated.{' '}
              {evaluation.incompleteReasons.join(', ')}
            </p>
          )}
        </div>
      )}
      {cards.length > 0 ? (
        <ul className="interaction-card-list">
          {cards.map((card) => (
            <InteractionResultCard key={card.pairKey} card={card} />
          ))}
        </ul>
      ) : (
        <div
          className="interaction-card interaction-card--not-assessed"
          data-interaction-state="not-assessed"
        >
          <span className="interaction-state-badge interaction-state-badge--not-assessed">
            Not assessed
          </span>
          <p className="interaction-consequence">
            No ingredient pairs were assessed for this selection.
          </p>
        </div>
      )}
    </>
  );
}
