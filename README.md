# InterMED

InterMED is an open-source, offline-first Romanian medication reference Progressive Web App (PWA).

To maintain a strict regulatory boundary under EU MDR 2017/745 and MDCG 2019-11 Rev.1, InterMED splits its web build at **compile time** into two profiles:

- **`reference` (default production build, `npm run build` / `npm run build:reference`)**: A non-device medication reference library for simple local search, unaltered display of Romanian commercial medication metadata and active ingredients, local favorites, and links to official source documents (RCP/SmPC/PIL). Calculator routes, calculator formulas, and interaction-evaluation modules are excluded at compile time.
- **`clinical-preview` (internal development build, `npm run build:clinical-preview`)**: An explicit internal-only build that includes uncertified development calculators and future interaction prototypes on synthetic data. It must not be deployed to public users before a separate regulatory conformity program finishes.

**Release status:** Public deployment of the `reference` profile remains gated on written regulatory consultant sign-off, data-source rights clearance, and per-version owner approval. See the [intended-purpose and MDCG 2019-11 Rev.1 module-boundary record](docs/REFERENCE_INTENDED_PURPOSE_AND_BOUNDARIES.md), the [reference release-gate checklist](docs/REFERENCE_RELEASE_GATE_CHECKLIST.md), and the [preliminary EU MDR assessment](docs/REGULATORY_ASSESSMENT_MDR.md).

## Public `reference` profile scope

The `reference` profile is strictly limited to simple library retrieval and unaltered display of cleared source records:

- Search Romanian commercial products, active substances/DCI, and available ATC identifiers locally.
- Inspect ingredients, strength, formulation, regulatory provenance, and official RCP/SmPC/PIL source links without clinical interpretation, treatment ranking, or patient-specific warning prioritization.
- Keep favorites and recent searches locally in the browser without an account or patient identifiers.
- Use previously cached reference shells and catalogues offline with integrity-verified updates.

Multi-drug interaction checking and patient-specific calculators are **excluded** from the `reference` build at compile time and remain isolated in `clinical-preview`.

The canonical client is responsive React + TypeScript + Vite, using IndexedDB through Dexie. It targets iPhone/iPad Safari (Share → Add to Home Screen), Android, Windows, macOS and Linux browsers. Installation UI varies by platform; offline use requires an initial successful load/download and available browser storage.

Appwrite Cloud is MVP infrastructure: Sites connected to GitHub, Functions for ingestion, normalized database services and Storage. Frankfurt/EU is preferred. Infrastructure does not imply mandatory Appwrite Auth: no account or anonymous authentication session is required merely to read permitted public reference datasets.

## Safety and data rights

The clinician remains in control. Clinical content must expose sources and versions; missing information is not a normal or safe result. An LLM cannot invent interactions, doses, contraindications or regulatory content. Interaction-provider selection and dataset redistribution/offline rights remain unresolved release gates. Public availability is not permission to redistribute. Do not copy Mediately content.

Calculators follow the medication/interaction core. Later phases retain clinician workspaces, optional accounts, patient longitudinal data, OCR with confirmation, clinical pathways, evidence, AI assistance and external backup. Patient data require separate privacy/security/compliance approval.

## Project documents and contribution

For the credential-free contributor shell, use Node 24.21.0/npm 11.19.0, then `npm ci --no-fund`, `npx playwright install --with-deps chromium webkit` and `npm run check`. Start the local app with `npm run dev`. See [development commands and environment](docs/DEVELOPMENT.md) and [Milestone 1 acceptance evidence](docs/MILESTONE_1_EVIDENCE.md).

See [privacy, local storage and diagnostics](docs/PRIVACY.md) for the current browser data and export/delete behavior.

Start with the [planning index](plan/README.md). [Requirements](plan/REQUIREMENTS.md) control product scope, [architecture](plan/ARCHITECTURE.md) controls boundaries, [clinical safety](plan/CLINICAL_SAFETY.md) is non-negotiable, and the [build plan](plan/CODEX_BUILD_PLAN.md) orders future implementation.

Contributions through issues and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). Native application development is cancelled; iPhone/iPad support is through Safari/PWA. Documentation-only changes need no proprietary dataset or cloud credentials. See the [source/tool guide](plan/InterMED_SOURCES_AND_SDKS.md) for future implementation references.

## License

First-party code and documentation use [Apache License 2.0](LICENSE). Third-party clinical datasets and documents retain their own rights; Apache-2.0 does not license them.
