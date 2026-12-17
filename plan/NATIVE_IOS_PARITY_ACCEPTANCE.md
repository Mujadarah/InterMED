# Native iOS feature acceptance

Verify native user outcomes against approved requirements and shared fixtures.
Record the exact revision, fixture and result for each row before calling a
workflow verified.

| Area | Acceptance evidence |
| --- | --- |
| First launch | No data or grant, explicit fictional catalogue opt-in and exit, and opening a previously saved authorized synthetic generation. |
| Search | Same ordered results and totals on shared fictional fixtures for names, aliases, Romanian spelling, codes, ties, limits and no matches. A superseded search cannot return stale results. |
| Detail | Exact product, separate missing and unknown fields and source provenance, verbatim composition, distinct product states, ordered documents, and recovery after the catalogue or product becomes unavailable. |
| Status | Active and candidate versions distinguishable; exercise progress, interrupted update, prior version after cold reopen, expiry/revocation and no verified copy. No offline-ready claim when no copy is usable. |
| Favorites and settings | Exact product persistence, checked missing versus unchecked, duplicate rows, recent searches, backup preview/cancel/confirm/idempotence, local reset, and actual Files import/export round trip. |
| Calculators | All four tools agree against shared vectors for inputs, validation, units, rounding and warnings; Debug-only until separately approved. |
| Interaction preview | Same fictional scenarios, handoff, selections/duplicate handling, per-source evidence and no-record versus uncovered states, replacement and reset. No clinical activation. |
| Platform checks | Unsigned Debug and Release, exact native and data CI, iPhone offline cold reopen, VoiceOver, Dynamic Type and system Files checks. Signing and distribution are separate. |

The existing identity-only data approval does not grant live composition,
document links or document caching. Test behavior with fictional fixtures
under explicit test scope. Do not equate synthetic UI or simulator success
with live data approval or physical-device verification. Record each limit
in the PR rather than marking it verified.

Carry forward these additional native regressions: same-name pack/CIM disambiguation; unknown authorization, missing route and broken regulatory links; unavailable and removed product recovery without substituting a different identity; and confirmed Favorites removal without an active catalogue.
