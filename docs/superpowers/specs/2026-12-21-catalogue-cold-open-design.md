# Catalogue cold-open measurement

Measure local time to a searchable catalogue before changing the implementation. Use a generated 32,873-product identity-only fixture and the real offline runtime with a new instance per sample. No network, private data, storage format changes, or authorization changes.

A test-only baseline is safer than optimizing based on source inspection alone. Measure reopening separately from activation and network download. If repeated runs justify a change, prefer an in-memory handoff of the validation result inside one read operation over a new persisted projection; preserve disk validation, expiry/revocation, corruption fallback, and stable search results.
