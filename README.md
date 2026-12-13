# InterMED

InterMED is an open-source, offline-first web app being built for Romanian medication reference. It runs in the browser and can be installed as a Progressive Web App (PWA). The goal is to make local medication lookup, source references, and structured interaction information available without a mandatory account.

**Status: development preview. Not validated for clinical use.** A fresh default build does not download a medication catalogue. Do not use the development calculators or fictional interaction examples to make clinical decisions.

## What works today

- **Installation and offline use:** The app shell can reopen offline after it has cached successfully. Installation depends on browser support.
- **Medication search and details:** Search and detail screens read a locally available catalogue. Without one, they report that data are unavailable.
- **Favorites and recent searches:** Preferences stay in the current browser. **Status → Local preferences** provides JSON backup and restore, not cloud sync.
- **Development calculators:** BMI, Mosteller BSA, CKD-EPI 2021 creatinine eGFR, and Cockcroft–Gault creatinine clearance. Inputs are not saved as patient data.
- **Interaction checker:** An opt-in developer preview using fictional examples. The default build does not expose a live interaction checker.

The app is built with React, TypeScript, and Vite. Its local catalogue and preferences use IndexedDB through Dexie. Appwrite code for ingestion, publication, and reference-data access is in the repository; its presence does not enable live downloading or publication in the default app. See [privacy and local data](docs/PRIVACY.md) and the [Appwrite runbook](docs/APPWRITE_RUNBOOK.md).

## Run locally

Use Node **24.21.0** with npm **11.19.0** from the repository root:

```bash
npm ci --no-fund
npm run dev
```

No Appwrite credentials or proprietary data are needed. For a build without calculator or interaction modules, run `npm run build:reference`. To inspect the fictional interaction demo, use `npm run build:clinical-preview`; this does not enable a live provider.

Before running the full checks, install the pinned browsers and configure the separate **Node 22.23.2** executable as `INTERMED_NODE22_RUNTIME`. See [development setup](docs/DEVELOPMENT.md#secondary-node-22-runtime-for-the-compiled-artifact-test) for Windows and POSIX instructions.

```bash
npx playwright install --with-deps chromium webkit
npm run check
```

## Clinical safety and data rights

Clinical release is separate from code availability. It requires permitted data sources, documented provenance, clinical review and validation, and applicable security and regulatory checks. Missing information is not a negative result, and absence of an interaction record is not proof of safety. Do not submit identifiable patient data, credentials, or proprietary source material in issues, pull requests, or fixtures.

## Documentation and contributing

- [Requirements and roadmap](plan/README.md)
- [Architecture](plan/ARCHITECTURE.md) and [clinical safety](plan/CLINICAL_SAFETY.md)
- [Contributing](CONTRIBUTING.md) and [security reporting](SECURITY.md)

Focused pull requests are welcome. Use synthetic fixtures, keep changes scoped, and report which checks you ran.

## License

First-party code and documentation are licensed under [Apache 2.0](LICENSE). That license does not grant rights to third-party medication data, clinical documents, or provider content.
