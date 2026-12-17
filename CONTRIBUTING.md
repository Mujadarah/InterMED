# Contributing to InterMED

Start with [the plan](plan/README.md), [engineering rules](AGENTS.md) and [verification guide](docs/DEVELOPMENT.md). Use a focused branch and PR with regression tests, requirement IDs and reproducible evidence. Include device and OS versions for UI changes. Use synthetic fixtures only. Report vulnerabilities privately as described in SECURITY.md.

Keep clinical logic independent of SwiftUI, storage and provider SDKs. Changes to clinical logic, permissions or release scope require explicit approval.
