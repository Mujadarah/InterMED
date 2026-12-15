import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BMI_FORMULA,
  calculateFormula,
  CKD_EPI_2021_CREATININE_FORMULA,
  COCKCROFT_GAULT_FORMULA,
  FormulaRegistry,
  MOSTELLER_BSA_FORMULA,
  parseCalculatorNumber,
} from '@intermed/domain';
import type {
  CalculationInput,
  CalculationInputEcho,
  CalculationResult,
  FormulaDefinition,
  FormulaInputDefinition,
} from '@intermed/domain';
import { reviewForVersion } from '../application/formula-review';
import { useRouteHeadingFocus } from './route-focus';

const CALCULATORS = [
  { id: 'bmi', label: 'Body mass index (adult)', definition: BMI_FORMULA },
  {
    id: 'bsa-mosteller',
    label: 'Body surface area, Mosteller (adult estimate)',
    definition: MOSTELLER_BSA_FORMULA,
  },
  {
    id: 'egfr-ckd-epi-2021-cr',
    label: 'eGFR, CKD-EPI 2021 creatinine (adult)',
    definition: CKD_EPI_2021_CREATININE_FORMULA,
  },
  {
    id: 'crcl-cockcroft-gault',
    label: 'Creatinine clearance, Cockcroft–Gault (adult)',
    definition: COCKCROFT_GAULT_FORMULA,
  },
] as const;

type CalculatorId = (typeof CALCULATORS)[number]['id'];

function choiceLabelFor(label: string, definition: FormulaDefinition): string {
  if (reviewForVersion(definition) !== 'unreviewed') return label;
  return label.endsWith(')')
    ? `${label.slice(0, -1)}, unreviewed)`
    : `${label} (unreviewed)`;
}

function resultLabelFor(formulaId: string): string | null {
  if (formulaId === 'crcl-cockcroft-gault') {
    return 'Creatinine clearance (unindexed)';
  }
  return formulaId === 'egfr-ckd-epi-2021-cr' ? 'eGFR' : null;
}

const DECIMAL_ENTRY_HINT =
  'Use a dot or comma for decimals. Use a dot before three fractional digits.';

const WEIGHT_CONVENTION_NOTE =
  'InterMED has not calculated or validated the ideal or adjusted body weight entered, or the method used to derive it.';

function fieldLabelText(input: FormulaInputDefinition): string {
  if (input.kind === 'category') return input.label;
  if (input.id === 'age') return 'Age in years';
  return input.label;
}

function unitLabelText(inputId: string): string {
  return `${inputId.charAt(0).toUpperCase()}${inputId.slice(1)} unit`;
}

function helpText(input: FormulaInputDefinition): string {
  if (input.kind === 'category') return 'Choose one option.';
  if (input.id === 'age') {
    return 'Whole years, 18 or older for this release. No patient identifiers.';
  }
  const names: Record<string, string> = {
    weight: 'weight',
    height: 'height',
    creatinine: 'serum creatinine',
  };
  const name = names[input.id];
  return `Enter the ${name ?? input.label} as a number, without patient identifiers.${name ? ` ${DECIMAL_ENTRY_HINT}` : ''}`;
}

function defaultUnit(
  input: Exclude<FormulaInputDefinition, { kind: 'category' }>,
) {
  return input.id === 'height' && input.allowedUnits.includes('cm')
    ? 'cm'
    : input.canonicalUnit;
}

function runCalculation(
  definition: FormulaDefinition,
  rawValues: Readonly<Record<string, string>>,
  units: Readonly<Record<string, string>>,
  selections: Readonly<Record<string, string>>,
  confirmedChecks: readonly string[],
): CalculationResult {
  const registry = new FormulaRegistry();
  registry.register(definition);
  const inputs: Record<string, CalculationInput | undefined> = {};
  const parseErrorMessages = new Map<string, string>();
  for (const input of definition.inputs) {
    if (input.kind === 'category') {
      const selected = selections[input.id];
      inputs[input.id] =
        selected === undefined || selected === ''
          ? undefined
          : { category: selected };
      continue;
    }
    const raw = rawValues[input.id] ?? '';
    if (raw.trim() === '') {
      inputs[input.id] = undefined;
      continue;
    }
    const parsed = parseCalculatorNumber(raw);
    if (parsed.kind === 'valid') {
      inputs[input.id] = {
        value: parsed.value,
        unit: units[input.id] ?? defaultUnit(input),
      };
    } else {
      if (parsed.kind !== 'invalid-number') {
        parseErrorMessages.set(input.id, parsed.message);
      }
      inputs[input.id] = {
        value: Number.NaN,
        unit: units[input.id] ?? defaultUnit(input),
      };
    }
  }
  const result = calculateFormula(registry, {
    formulaId: definition.formulaId,
    formulaVersion: definition.formulaVersion,
    inputs,
    ...(confirmedChecks.length > 0 ? { confirmedChecks } : {}),
  });
  if (result.status === 'invalid-input') {
    const height = inputs.height;
    const heightDefinition = definition.inputs.find(
      (input) => input.id === 'height',
    );
    const cm =
      heightDefinition?.kind !== 'category'
        ? heightDefinition?.plausibleRangeByUnit.cm
        : undefined;
    return {
      ...result,
      errors: result.errors.map((error) => {
        if (
          error.inputId === 'height' &&
          error.code === 'out-of-range' &&
          height &&
          'unit' in height &&
          height.unit === 'm' &&
          cm &&
          height.value >= cm.min &&
          height.value <= cm.max
        ) {
          return {
            ...error,
            message: `${error.message} If you entered centimetres, switch Height unit to cm.`,
          };
        }
        if (error.code !== 'invalid-value') return error;
        const formatMessage = parseErrorMessages.get(error.inputId);
        return formatMessage ? { ...error, message: formatMessage } : error;
      }),
    };
  }
  return result;
}

function echoDescription(echo: CalculationInputEcho) {
  if (echo.kind === 'category') {
    return (
      <>
        Submitted {echo.submittedCategory ?? 'none'}; selected{' '}
        {echo.selectedOptionId ?? 'none'}
        {echo.selectedOptionLabel ? ` (${echo.selectedOptionLabel})` : ''}.
      </>
    );
  }
  return (
    <>
      Submitted {echo.submittedValue} {echo.submittedUnit}; normalized{' '}
      {echo.normalizedValue} {echo.normalizedUnit}
      {echo.conversions.map((conversion, index) => (
        <span key={index}>
          ; converted {conversion.fromUnit} to {conversion.toUnit} (factor{' '}
          {String(conversion.factor)}, input {String(conversion.inputValue)} →
          converted {String(conversion.convertedValue)})
        </span>
      ))}
      .
    </>
  );
}

/**
 * Development-only calculators for BMI, Mosteller BSA, CKD-EPI 2021 eGFR and
 * Cockcroft–Gault creatinine clearance. Inputs are ephemeral component state:
 * never persisted, never pre-filled, cleared on unmount. Results are
 * display-only and never reused.
 */
export function CalculatorsPage() {
  const [calculatorId, setCalculatorId] = useState<CalculatorId>('bmi');
  const definition = (
    CALCULATORS.find((item) => item.id === calculatorId) ?? CALCULATORS[0]
  ).definition;

  const [rawValues, setRawValues] = useState<Record<string, string>>({});
  const [units, setUnits] = useState<Record<string, string>>({});
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [result, setResult] = useState<CalculationResult | null>(null);

  // This route's chunk resolves after the App's pathname effect, so the
  // heading takes the pending route focus once it is in the document.
  useRouteHeadingFocus();

  const pageRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const selector =
      result?.status === 'invalid-input' ||
      result?.status === 'unit-error' ||
      result?.status === 'out-of-population'
        ? 'input[aria-invalid="true"], select[aria-invalid="true"], fieldset[aria-invalid="true"] input'
        : result?.status === 'confirmation-required' ||
            (result?.status === 'ok' && result.confirmedChecks.length > 0)
          ? '.calculator-result h2'
          : null;
    if (selector) {
      pageRef.current?.querySelector<HTMLElement>(selector)?.focus();
    }
  }, [result]);

  const inputLabels = useMemo(
    () =>
      new Map(
        definition.inputs.map((input) => [input.id, fieldLabelText(input)]),
      ),
    [definition],
  );

  const fieldErrors = useMemo(() => {
    const messages: Record<string, string[]> = {};
    const list =
      result?.status === 'invalid-input'
        ? result.errors
        : result?.status === 'unit-error'
          ? result.unitErrors
          : result?.status === 'out-of-population'
            ? result.limitsHit
            : [];
    for (const error of list) {
      (messages[error.inputId] ??= []).push(error.message);
    }
    return messages;
  }, [result]);

  function clearResult() {
    setResult(null);
  }

  function clearInputs() {
    setRawValues({});
    setUnits({});
    setSelections({});
    setResult(null);
  }

  function selectCalculator(next: CalculatorId) {
    if (next === calculatorId) return;
    // Never reinterpret an entered value under a different unit. The rule
    // applies per input id across calculators: an empty field takes the next
    // calculator's default unit; an entered value keeps its unit when the
    // next calculator declares the same input id and accepts the unit, and is
    // cleared otherwise. Values for inputs the next calculator does not have
    // are cleared so they cannot leak into another calculator. The previous
    // result belonged to the other calculator.
    const nextDefinition = (
      CALCULATORS.find((item) => item.id === next) ?? CALCULATORS[0]
    ).definition;
    const nextRaw: Record<string, string> = {};
    const nextUnits: Record<string, string> = {};
    const nextSelections: Record<string, string> = {};
    for (const input of nextDefinition.inputs) {
      if (input.kind === 'category') {
        const kept = selections[input.id];
        if (kept) nextSelections[input.id] = kept;
        continue;
      }
      const raw = rawValues[input.id] ?? '';
      const current = definition.inputs.find((item) => item.id === input.id);
      const unit =
        units[input.id] ??
        (current && current.kind !== 'category'
          ? defaultUnit(current)
          : defaultUnit(input));
      if (raw.trim() === '' || !input.allowedUnits.includes(unit)) {
        nextUnits[input.id] = defaultUnit(input);
        continue;
      }
      nextRaw[input.id] = raw;
      nextUnits[input.id] = unit;
    }
    setCalculatorId(next);
    setRawValues(nextRaw);
    setUnits(nextUnits);
    setSelections(nextSelections);
    setResult(null);
  }

  function submit(confirmedChecks: readonly string[]) {
    setResult(
      runCalculation(definition, rawValues, units, selections, confirmedChecks),
    );
  }

  const confirmationIds =
    result?.status === 'confirmation-required'
      ? result.checks.map((check) => check.id)
      : [];

  // Once calculated, the badge reflects the returned result (which pins the
  // exact formula id and version); before any calculation it reflects the
  // selected definition.
  const isUnreviewed = reviewForVersion(definition) === 'unreviewed';
  const reviewBadge = result
    ? result.reviewMarker
    : isUnreviewed
      ? 'UNREVIEWED'
      : 'CLINICALLY REVIEWED';
  const okResultLabel =
    result?.status === 'ok' ? resultLabelFor(result.formulaId) : null;
  const conventionEcho =
    result?.status === 'ok'
      ? result.inputEcho.find((echo) => echo.inputId === 'weightConvention')
      : undefined;
  const conventionLabel = conventionEcho?.selectedOptionLabel ?? undefined;
  const showWeightConventionNote =
    conventionEcho?.selectedOptionId === 'ideal' ||
    conventionEcho?.selectedOptionId === 'adjusted';

  return (
    <section
      ref={pageRef}
      className="calculators-page"
      aria-labelledby="calculators-title"
    >
      <h1 id="calculators-title" tabIndex={-1}>
        Calculators
      </h1>
      <p className="lead">
        Body mass index, body surface area, CKD-EPI 2021 eGFR and
        Cockcroft–Gault creatinine clearance estimates for development and
        review. Synthetic use only.
      </p>
      <p className="calculator-banner" role="note">
        Development preview — not for clinical use.
      </p>

      <form
        className="calculator-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit([]);
        }}
      >
        <fieldset className="calculator-choice" role="radiogroup">
          <legend>Choose a calculator</legend>
          <div className="calculator-choice-list">
            {CALCULATORS.map((choice) => (
              <label key={choice.id}>
                <input
                  type="radio"
                  name="calculator"
                  value={choice.id}
                  checked={calculatorId === choice.id}
                  onChange={() => selectCalculator(choice.id)}
                />{' '}
                {choiceLabelFor(choice.label, choice.definition)}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="calculator-fields">
          {definition.inputs.map((input) => {
            const fieldId = `calculator-${input.id}`;
            const helpId = `${fieldId}-help`;
            const errorId = `${fieldId}-error`;
            const inputErrors = fieldErrors[input.id];
            const describedBy = inputErrors ? `${helpId} ${errorId}` : helpId;
            if (input.kind === 'category') {
              return (
                <fieldset
                  key={input.id}
                  role="radiogroup"
                  className="calculator-field calculator-category"
                  aria-invalid={inputErrors ? 'true' : undefined}
                  aria-describedby={describedBy}
                >
                  <legend>{input.label}</legend>
                  <div className="calculator-category-options">
                    {input.options.map((option) => (
                      <label key={option.id}>
                        <input
                          type="radio"
                          name={fieldId}
                          value={option.id}
                          checked={(selections[input.id] ?? '') === option.id}
                          onChange={() => {
                            setSelections((previous) => ({
                              ...previous,
                              [input.id]: option.id,
                            }));
                            clearResult();
                          }}
                        />{' '}
                        {option.label}
                      </label>
                    ))}
                  </div>
                  <p id={helpId} className="calculator-help">
                    {helpText(input)}
                  </p>
                  {inputErrors && (
                    <p id={errorId} className="calculator-field-error">
                      {inputErrors.join(' ')}
                    </p>
                  )}
                </fieldset>
              );
            }
            const unitId = `${fieldId}-unit`;
            const raw = rawValues[input.id] ?? '';
            const unit = units[input.id] ?? defaultUnit(input);
            const isUnitError =
              result?.status === 'unit-error' && Boolean(inputErrors);
            const hasUnits = input.allowedUnits.length > 1;
            const valueInput = (
              <input
                id={fieldId}
                type="text"
                inputMode={input.id === 'age' ? 'numeric' : 'decimal'}
                autoComplete="off"
                value={raw}
                aria-invalid={
                  inputErrors && (!hasUnits || !isUnitError)
                    ? 'true'
                    : undefined
                }
                aria-describedby={describedBy}
                onChange={(event) => {
                  const entered = event.currentTarget.value;
                  setRawValues((previous) => ({
                    ...previous,
                    [input.id]: entered,
                  }));
                  clearResult();
                }}
              />
            );
            return (
              <div key={input.id} className="calculator-field">
                <label htmlFor={fieldId}>{fieldLabelText(input)}</label>
                {hasUnits ? (
                  <div className="calculator-value-unit">
                    {valueInput}
                    <label className="calculator-unit-label" htmlFor={unitId}>
                      {unitLabelText(input.id)}
                    </label>
                    <select
                      id={unitId}
                      value={unit}
                      aria-invalid={isUnitError ? 'true' : undefined}
                      aria-describedby={isUnitError ? errorId : undefined}
                      onChange={(event) => {
                        const selected = event.currentTarget.value;
                        setUnits((previous) => ({
                          ...previous,
                          [input.id]: selected,
                        }));
                        clearResult();
                      }}
                    >
                      {input.allowedUnits.map((allowed) => (
                        <option key={allowed} value={allowed}>
                          {allowed}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  valueInput
                )}
                <p id={helpId} className="calculator-help">
                  {helpText(input)}
                </p>
                {inputErrors && (
                  <p id={errorId} className="calculator-field-error">
                    {inputErrors.join(' ')}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <div className="calculator-actions">
          <button type="submit">Calculate</button>
          <button
            type="button"
            className="calculator-reset"
            onClick={clearInputs}
          >
            Clear inputs
          </button>
        </div>
      </form>

      <section className="calculator-result" aria-label="Calculation result">
        <div role="status" aria-atomic="true">
          {!result && <p>No result yet. Enter values and choose Calculate.</p>}

          {result?.status === 'ok' && (
            <>
              {okResultLabel && (
                <p className="calculator-result-label">{okResultLabel}</p>
              )}
              <h2 className="calculator-value" tabIndex={-1}>
                Result: {result.displayValue.toFixed(result.precision)}{' '}
                {result.unit}
                {conventionLabel ? ` — weight entered: ${conventionLabel}` : ''}
              </h2>
              {showWeightConventionNote && (
                <p className="calculator-weight-convention-note">
                  {WEIGHT_CONVENTION_NOTE}
                </p>
              )}
              {result.classification && (
                <div className="calculator-classification">
                  <p>Classification: {result.classification.label}</p>
                  {result.classificationNote && (
                    <p>{result.classificationNote}</p>
                  )}
                </div>
              )}
              <details className="calculation-details">
                <summary>Calculation details</summary>
                <dl>
                  <div>
                    <dt>Unrounded value</dt>
                    <dd>
                      {String(result.unroundedValue)} {result.unit}
                    </dd>
                  </div>
                  {result.inputEcho.map((echo) => (
                    <div key={echo.inputId}>
                      <dt>{echo.inputId}</dt>
                      <dd>{echoDescription(echo)}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            </>
          )}

          {result?.status === 'confirmation-required' && (
            <div className="calculator-confirmation">
              <h2 tabIndex={-1}>
                These values need explicit confirmation before calculation:
              </h2>
              <ul>
                {result.checks.map((check) => (
                  <li key={check.id}>{check.message}</li>
                ))}
              </ul>
              <button type="button" onClick={() => submit(confirmationIds)}>
                I confirm these values
              </button>
            </div>
          )}
        </div>

        <div className="calculator-errors" role="alert" aria-atomic="true">
          {(result?.status === 'invalid-input' ||
            result?.status === 'unit-error') && (
            <>
              <p>
                {result.status === 'invalid-input'
                  ? 'These inputs cannot be calculated:'
                  : 'These units cannot be used:'}
              </p>
              <ul>
                {(result.status === 'invalid-input'
                  ? result.errors
                  : result.unitErrors
                ).map((error, index) => (
                  <li key={`${error.inputId}-${index}`}>
                    {inputLabels.get(error.inputId) ?? error.inputId}:{' '}
                    {error.message}
                  </li>
                ))}
              </ul>
            </>
          )}

          {result?.status === 'out-of-population' && (
            <>
              <p>Outside this release&apos;s scope:</p>
              <ul>
                {result.limitsHit.map((hit) => (
                  <li key={hit.guardId}>{hit.message}</li>
                ))}
              </ul>
            </>
          )}

          {result?.status === 'unavailable' && <p>{result.reason}</p>}
        </div>
      </section>

      <section className="calculator-meta" aria-label="Formula information">
        <p className="review-badge">Review status: {reviewBadge}</p>
        <h2>
          {isUnreviewed
            ? definition.title
            : definition.title.replace(' candidate)', ')')}
        </h2>
        <p>Formula version: {definition.formulaVersion}</p>
        <p>
          Primary reference: {definition.primaryReference.citation}{' '}
          <a
            href={definition.primaryReference.urlOrDoi}
            target="_blank"
            rel="noopener noreferrer"
            tabIndex={0}
          >
            Open primary reference in a new tab
          </a>
        </p>
        <h3>Limitations</h3>
        <ul>
          {definition.limitations.map((limitation) => (
            <li key={limitation}>{limitation}</li>
          ))}
        </ul>
      </section>
    </section>
  );
}
