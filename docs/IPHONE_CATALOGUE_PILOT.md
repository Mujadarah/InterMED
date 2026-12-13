# Private iPhone identity pilot

Only the explicit pilot build renders the Files screen at the root. From a clean checkout with the pinned Node and npm versions, run `npm ci`, then

```sh
npm run build --workspace @intermed/web -- --mode catalogue-pilot --outDir ../../artifacts/pilot-shell
```

The shell is in `artifacts/pilot-shell`. Use a separate HTTPS test origin. The normal build remains unchanged. The pilot opens only `intermed-private-pilot` on this device. It has no checker, clinical decision tools, remote dataset reader, patient workflow or account requirement.

## Generate privately on Denis’s computer

Use a private, unsynced directory outside Git. Never run this in CI or place the inputs or output in the site, Appwrite, PR, logs, traces or test artifacts. Use only if permitted by the sources. Reuse and redistribution rights remain unreviewed. From the repository root in Bash with Python 3 and the dependencies installed above, run

```sh
set -euo pipefail
umask 077
repo="$PWD"
private="$(mktemp -d)"
npx --no-install rolldown scripts/private-pilot.mjs --platform node -f esm -o "$private/generate.mjs"
cd "$private"
python3 -m venv env
env/bin/python -m pip install openpyxl==3.1.5
curl -fSL --retry 3 https://nomenclator.anm.ro/files/nomenclator.xlsx -o ro.xlsx
curl -fSL --retry 3 https://ec.europa.eu/health/documents/community-register/ods/ods_products.json -o eu.json
env/bin/python "$repo/scripts/pilot-rows.py" | node generate.mjs
printf 'Private file at %s/pilot.json\n' "$private"
```

These rolling downloads are linked by [ANMDMR](https://nomenclator.anm.ro/medicamente) and the [European Commission Union Register](https://ec.europa.eu/health/documents/community-register/html/). Generate immediately after downloading. Snapshot means UTC assembly date, not upstream publication or authorisation date. A new run creates a new generation.

- Take the first five distinct IDs with distinct nonempty ingredient labels in source order per source. ANMDMR uses the active worksheet’s Cod CIM, Denumire comerciala, DCI, Forma farmaceutica and Concentratie. Preserve the full DCI label without splitting combinations or calculating doses.
- For the EU dataset select Human, Centrally authorised, Active records with EUNumber and English Name and ActiveSubstance text. Preserve these labels and the EU number. No separate strength or form is mapped. Missing fields read “not provided”. Attribution is © European Union, European Commission, Union Register of medicinal products, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), selected and reformatted. EU authorisation cannot establish Romanian market availability.
- Each source has separate stable IDs and provenance. Ingredient links are unresolved source text, with no cross-source equivalence. Verify labels against the downloads before use. The single UTF-8 JSON envelope has format `intermed-pilot-1`, a manifest for `intermed-pilot` and the exact serialized schema-v1 string in `text`. Checksums detect corruption and cannot authenticate the sender. Only import your own file. Limits are 2,000,000 bytes and 50 products.

To smoke-test both generation scripts without downloading official data, run
`python3 scripts/test-private-pilot.py` from the repository root with
`openpyxl==3.1.5` and the repository dependencies installed. The test only
uses fictional source rows and cleans up its temporary files.

## Device acceptance

1. Transfer only pilot.json directly to **On My iPhone** in Files. Avoid synced folders. Open the pilot root in Safari and add to Home Screen. Launch from that icon online and wait for **Shell available offline** before importing. Safari and the installed app can have separate storage.
2. Choose **Import from Files** in the installed app. Check ten products. Search by commercial name and then by ingredient. Expand one result from each source and compare IDs, labels, date, URL and any supplied form and strength with the inputs. Do not enter patient information.
3. Enable airplane mode with Wi-Fi off, close and reopen from the same icon and repeat. Try a malformed copy and verify the working version remains after reopening. Browser storage may be evicted by iOS.
4. Remove private files after testing and clear the dedicated test origin’s data when finished.
