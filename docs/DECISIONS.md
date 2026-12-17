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
- 2026-12-17 — [Native iOS is the sole product](../plan/NATIVE_IOS.md). Native launch, search, memory, energy and offline recovery are verified against native baselines.

## Pending review as of 2026-12-12

- **Calculator input:** [PR #122](https://github.com/Mujadarah/InterMED/pull/122)
  tracks unambiguous comma decimals and explicit handling of ambiguous
  separators. The clinical reviewer owns the numeric interpretation decision;
  accessibility changes can proceed independently.
- [Clinical safety](../plan/CLINICAL_SAFETY.md) and
  [source requirements](../plan/REQUIREMENTS.md) remain in effect during
  synthetic testing. No new provider, redistribution or clinical release
  approval is recorded here.
