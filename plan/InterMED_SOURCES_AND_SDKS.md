# InterMED sources, SDKs and documentation guide

## Scope

Use Swift, SwiftUI, XCTest, Foundation and Xcode. Follow the [native scope](NATIVE_IOS.md), [Apple developer documentation](https://developer.apple.com/documentation/) and [Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/). Assess new dependencies before adoption.

### Appwrite infrastructure from MVP

Use the native transport only in adapters and only for nonsecret permitted operations. Server Node SDK/API keys belong in Functions/controlled operator tools. Select supported runtime/SDK versions during provisioning.

Primary references: [regions](https://appwrite.io/docs/products/network/regions), [database products](https://appwrite.io/docs/products/databases), [Storage](https://appwrite.io/docs/products/storage), [Functions](https://appwrite.io/docs/products/functions), [permissions](https://appwrite.io/docs/advanced/security/permissions), [Auth](https://appwrite.io/docs/products/auth), [CLI](https://appwrite.io/docs/tooling/command-line/installation).

Frankfurt is preferred; the final database product/configuration, domain and production settings are open. Auth is later/optional. Public reference reads need no mandatory anonymous session. See [APPWRITE.md](APPWRITE.md).

### Clinical/reference sources

[ANMDMR Nomenclator](https://nomenclator.anm.ro/medicamente) is the canonical initial Romanian source strategy; see [DATA_SOURCES.md](DATA_SOURCES.md) for unresolved rights and [MEDICATION_DATA.md](MEDICATION_DATA.md) for ingestion. RCP/prospect links/data retain exact document provenance.

[ATC/DDD](https://atcddd.fhi.no/atc_ddd_index/) and interaction providers require separate licenses. No Mediately copying. No interaction supplier is selected; assess structured contracts, clinical quality, evidence, versioning and offline redistribution rights. [INTERACTIONS.md](INTERACTIONS.md) defines the vendor-neutral interface.

Clinical calculator implementation needs a formula-specific primary reference, version, units/population limits and tests. SDK documentation cannot supply clinical validation.

### Later cloud/evidence integrations

Google Drive, OneDrive and Dropbox remain BackupProvider candidates, with native authorization and server-adapter boundaries reviewed before implementation: [Drive](https://developers.google.com/drive/api/guides/about-sdk), [Microsoft Graph OneDrive](https://learn.microsoft.com/en-us/graph/onedrive-concept-overview), [Dropbox](https://www.dropbox.com/developers/documentation). Do not add an SDK or integration until privacy, recovery, permissions and dependency review is complete.

FHIR-aware models and licensed ICD/LOINC/UCUM/SNOMED CT mappings are later compatibility work, not MVP hospital integration. AI-provider selection is later, privacy-gated and subordinate to [CLINICAL_SAFETY.md](CLINICAL_SAFETY.md).

## Verification practice

Prefer current primary sources; record consulted date/version and capability limits. Use Context7 for library contracts, then verify against the exact SDK/service version before code changes. No credentials in tool output or committed examples. A planning reference does not authorize deployment, paid subscriptions or clinical-data publication.

## Additional clinical and interoperability references

The following useful non-native references are retained from the earlier source catalogue. Source/terminology rights, current API capabilities and clinical suitability still require assessment; links do not imply product selection or permission.

### Medical Interoperability Standards

- HL7 FHIR R5
  https://hl7.org/fhir/

- UCUM
  https://ucum.org/

- UCUM developer artifacts
  https://ucum.org/docs/artifacts

- LOINC
  https://loinc.org/

- LOINC license
  https://loinc.org/kb/license

- WHO ICD API
  https://icd.who.int/icdapi

- WHO ICD API documentation
  https://icd.who.int/docs/icd-api/APIDoc-Version2/

- SNOMED CT access
  https://www.snomed.org/get-snomed

- SNOMED CT licensing
  https://www.snomed.org/licensing


### Romanian Medication Data

- ANMDMR Nomenclatorul medicamentelor
  https://nomenclator.anm.ro/medicamente


### European Medication Data

- EMA Product Management Service (PMS) Public API
  https://api.pms.ema.europa.eu/public/v1/swagger


### Drug Classification

- WHO ATC/DDD Index
  https://atcddd.fhi.no/atc_ddd_index/


### Drug interaction candidate reference — assess for current MVP

- DrugBank API
  https://docs.drugbank.com/v1/

## Platform scope

The only client is native iOS. Verify permissions, compatibility and source rights separately.
