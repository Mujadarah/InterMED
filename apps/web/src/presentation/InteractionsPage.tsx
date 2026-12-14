import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router';
import {
  type DatasetStateSource,
  type MedicationProductId,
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

function SelectedProductsSection({
  selection,
  setSelection,
  current,
}: {
  selection: readonly MedicationProductId[];
  setSelection: (ids: readonly MedicationProductId[]) => void;
  current: { data: Result | null } | null;
}) {
  return (
    <>
      <Link to="/search" tabIndex={0}>
        Find a fictional product to add from its details
      </Link>
      <h2>Selected products</h2>
      {!selection.length && <p>No products selected.</p>}
      {selection.length > 0 && (
        <button type="button" onClick={() => setSelection([])}>
          Clear selection
        </button>
      )}
      {current && !current.data && (
        <p role="alert" className="search-error">
          Not evaluated. Clear the selection and check the local dataset.
        </p>
      )}
      {current?.data && (
        <>
          <ul className="interaction-selected-list">
            {current.data.products.map((product) => (
              <li className="interaction-selected-item" key={product.id}>
                <span>{product.commercialName}</span>
                <button
                  type="button"
                  onClick={() =>
                    setSelection(selection.filter((id) => id !== product.id))
                  }
                >
                  Remove {product.commercialName}
                </button>
              </li>
            ))}
          </ul>
          <EvaluationContent
            data={current.data}
            includeCoverageStatus={false}
          />
        </>
      )}
    </>
  );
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
  const [result, setResult] = useState<{
    generationId: string;
    ids: readonly MedicationProductId[];
    data: Result | null;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const generationId = generation?.synthetic ? generation.generationId : null;
  useEffect(() => {
    if (!generationId || !selection.length) return;
    let current = true;
    void checkInteractions(preview.openReader, generationId, selection).then(
      (data) => {
        if (current) setResult({ generationId, ids: selection, data });
      },
      () => {
        if (current) setResult({ generationId, ids: selection, data: null });
      },
    );
    return () => {
      current = false;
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
          selection={selection}
          setSelection={setSelection}
          current={current}
        />
      )}
      <div role="status" aria-live="polite">
        {checking && <p>Checking examples…</p>}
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
