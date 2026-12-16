# InterMED native web-parity implementation plan

**Acceptance:** Cover the behavior of every implemented web route in the native
app. Preserve existing source and clinical gates. UI can be idiomatic SwiftUI;
browser-specific controls have a native equivalent, not a literal port. Keep
the web client unchanged. Denis will involve Brandon after parity, not at a
simulator checkpoint.

## Route-by-route acceptance

| Web route | Existing native behavior | Remaining work and proof |
| --- | --- | --- |
| `/` | Catalogue tab with explicit empty/demo states and navigation | Compare the first-run actions and the path back to search; cover empty and activated datasets in simulator. |
| `/search` | Indexed offline results, Romanian folding and CIM/ATC lookup; exact strength and Back context | Complete pack/CIM disambiguation, no stale result after replacing a query, and compare the web's rank/tie behavior against shared fixtures. Verify the newest query wins even if cancelled work completes out of order. |
| `/medication/:productId` | Product identity and source/version, explicit missing/unknown states | Show route, pack and authorization reference fields only as provided; map linked ingredients and authorized source documents. Test missing, unknown, revoked/removed, broken link and same-name presentations separately. |
| `/favorites` | Stable IDs, persistence, offline rows, import/export preview, local reset | Verify confirmed removal without an active catalogue. Add a recovery search for saved products missing from a checked generation and distinguish them from unchecked products. Verify duplicate-name disambiguation and retained Favorites after update. |
| `/status` | Isolated catalogue controls, native preferences, local clear/restore and source details | Compare progress, last-good, stale and error states with the web client. Test interrupted and revoked updates and clean cold reopen without a network. Keep the actual native source grant empty until separately approved. |
| `/calculators` | Four versioned Debug tools with shared golden vectors | Compare form-state validation, units, rounding and warnings per tool, then exercise the four UI flows in simulator. Do not remove clinical release gates. |
| `/interactions` | Opt-in Debug-only fictional selection, report and source comparison | Compare reviewed mappings, duplicate/unresolved inputs, row removal/replacement, coverage, evidence details and report reset using the same synthetic scenarios. Do not enable any real interaction source. |
| Not found / browser shell | Native navigation and unavailable screen; no service worker | Test Back and route recovery without silently substituting another product. Native install/help and data status replace browser-only controls. |

For each slice, add a failing fixture or UI assertion, implement, run the Swift
suite and relevant simulator tests, and verify both CI workflows on the exact
draft head before proceeding. A parity report must separate implemented
behavior, verified behavior, enabled data, and release approval.
