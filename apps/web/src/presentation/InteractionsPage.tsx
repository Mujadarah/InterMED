import { useEffect, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router';
import {
  type DatasetStateSource,
  type MedicationProductId,
} from '@intermed/domain';
import {
  checkerSource,
  checkInteractions,
  coverageLabel,
} from '../application/interaction-checker';
import type { PreviewStore } from '../application/services';
import { useRouteHeadingFocus } from './route-focus';

type Result = Awaited<ReturnType<typeof checkInteractions>>;

function hasIncompleteCoverage(evaluation: Result['evaluation']) {
  return (
    !evaluation.coverageComplete || !evaluation.evaluatedPairCoverage.length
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
    <section>
      <h1 tabIndex={-1}>Interaction preview</h1>
      <p role="note">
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
      {failed && <p role="alert">Examples could not be loaded.</p>}
      {generation && !generation.synthetic && (
        <p role="alert">
          Not evaluated. Only synthetic examples are supported.
        </p>
      )}
      {generationId && (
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
            <p role="alert">
              Not evaluated. Clear the selection and check the local dataset.
            </p>
          )}
          {current?.data && (
            <>
              <ul>
                {current.data.products.map((product) => (
                  <li key={product.id}>
                    {product.commercialName}{' '}
                    <button
                      type="button"
                      onClick={() =>
                        setSelection(
                          selection.filter((id) => id !== product.id),
                        )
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
  return (
    <>
      <h2>Ingredient pairs</h2>
      {evaluation.duplicateExposure.map((item) => (
        <p role="alert" key={item.ingredientId}>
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
      <ul>
        {evaluation.evaluatedPairCoverage.map((entry) => (
          <li key={entry.pair.join('|')}>
            {entry.pair.map(name).join(' + ')} — {coverageLabel(entry)}
          </li>
        ))}
      </ul>
      {evaluation.interactions.map((record) => (
        <p key={record.id}>
          {name(record.ingredientAId)} + {name(record.ingredientBId)} —{' '}
          {record.severity} · {record.sourceVersion}
        </p>
      ))}
      {evaluation.evidence.map((item) => (
        <p key={item.id}>
          {item.title} · {item.sourceVersion} · {item.reviewStatus}
        </p>
      ))}
      {evaluation.disagreements?.map((item) => (
        <p role="alert" key={item.pair.join('|')}>
          Conflicting source terms for {item.pair.map(name).join(' + ')}.{' '}
          {item.severityTerms
            .map((term) =>
              [term.sourceId, term.sourceVersion, term.severity].join(' · '),
            )
            .join(' / ')}
        </p>
      ))}
    </>
  );
}
