# Importer CI hardening evidence — 2026-10-14

Historical Windows artifact integration evidence, not current acceptance.

## 1. Importer handler artifact timeout

Observed failure: supplied Windows job 114998950195 exhausted the 60,000 ms test deadline (reported duration 60,213 ms). The test independently compiles/typechecks the package sources twice, derives two locks to prove determinism, seeds an isolated verified tarball cache, performs offline `npm ci`, executes the handler and cleans up. Its timeout covers all of that work. The original CI log does not identify which phase consumed the time; attributing it specifically to compilation, installation, network fallback or contention would be unsupported.

Fix: a named `handlerArtifactTimeout = 120_000` applies only to this complete integration. Both builds and all existing checks remain. Sharing the build would remove the independent-build lock determinism proof. Other function-source fixtures deliberately have different import graphs, so they are not interchangeable build fixtures. No production builder cache, global timeout, retry, skip, dependency or assertion changed. The comment describes the evidence limit explicitly.

File changed: `tests/importer/artifact.test.ts` (Prettier reindents the long test call after introducing the named argument; the test body is functionally unchanged).

Before: local unchanged targeted run 1/1 passed, test body 9.70 s; the CI timeout did not reproduce. After: five separate targeted invocations, 5/5 passed (body times 6.80, 6.29, 6.23, 5.89 and 5.38 s). The 13 unselected tests in each focused invocation are test-name filtering, not newly introduced skips. The final full suite ran all 14 artifact-file tests successfully.

Evidence: `importer-before.log`, `importer-after-1.log` through `importer-after-5.log`.

Remaining risk: the larger explicit budget gives headroom but does not measure or optimize an unobserved slow phase. A future Windows CI run must confirm it is sufficient; phase timing is the next useful diagnostic if it recurs.
