# Decision log

Keep a dated entry for each decision and link its evidence. Append a new entry
when a decision changes, identifying the earlier entry it supersedes. A proposal
stays pending until the relevant owner records approval and scope.

## Recorded decisions

- 2026-10-06 — [Database configuration](decisions/0001-appwrite-database-product.md)
  and [environment separation](decisions/0002-environment-strategy.md) define
  the infrastructure boundaries. Provisioning needs its own authorization.
- 2026-10-07 — [Synthetic importer boundaries](decisions/0003-synthetic-importer-boundaries.md)
  limit importer verification to synthetic inputs. Real sources require a
  rights decision and clinical review.
- 2026-10-14 — The [precache budget](decisions/0004-precache-asset-budget.md)
  applies to the whole offline shell, including route chunks.
- 2026-10-20 — [Performance budgets](decisions/0005-performance-budgets.md)
  apply to the production build and synthetic search measurements.

## Pending review as of 2026-12-12

- **Reference build:** [PR #118](https://github.com/Mujadarah/InterMED/pull/118)
  tracks an opt-in build that excludes the clinical preview from its
  distribution and offline cache. The existing build and release commands
  stay unchanged unless the project owner approves a separate change to the
  public default after reviewing the isolation evidence.
- **Calculator input:** [PR #122](https://github.com/Mujadarah/InterMED/pull/122)
  tracks unambiguous comma decimals and explicit handling of ambiguous
  separators. The clinical reviewer owns the numeric interpretation decision;
  accessibility changes can proceed independently.
- [Clinical safety](../plan/CLINICAL_SAFETY.md) and
  [source requirements](../plan/REQUIREMENTS.md) remain in effect during
  synthetic testing. No new provider, redistribution or clinical release
  approval is recorded here.
