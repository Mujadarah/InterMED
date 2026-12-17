# Medication data packages

- **domain** defines normalized medication records, integrity checks and clinical reference contracts without UI or provider dependencies.
- **data-access** validates source documents against the domain using pinned schemas.
- **importer** prepares candidate data for controlled publication. Importers must preserve provenance, quarantine malformed inputs and avoid client credentials.

Use public package exports. Run the [data checks](../docs/DEVELOPMENT.md) before changing any contract. Verify compatibility with the native Swift reader and its fixed regression fixtures before publication.
