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

- A separate reference build must demonstrate that preview code is absent
  from its distribution and offline cache before any change to the default.
- Numeric input conventions need review for comma decimals and ambiguous
  thousands separators. Accessibility changes can proceed independently.
- [Clinical safety](../plan/CLINICAL_SAFETY.md) and
  [source requirements](../plan/REQUIREMENTS.md) remain in effect during
  synthetic testing. No new provider, redistribution or clinical release
  approval is recorded here.
