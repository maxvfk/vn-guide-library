# Data-only prototype — M1/M2 (2026-12-07)

## Decision
Owner approved trial of D-009. Imported HTML remains inert: only schemaVersion 1 initial-guide JSON is projected and rendered by trusted DOM code. Active imported JS, storage bridge, original CSS and HTML-only sections are outside this trial. The local library uses native IndexedDB in production, and a test-only memory provider for the restricted environment.

## Actual verification
Chromium 144.0.7559.96, Playwright 1.57.0; Node 22.16.0.
- node --check app.js: passed.
- python tests/test_data_only.py --dom-only: passed both groups. The exact tested code was transferred to GitHub and blob SHAs checked.
- Core: inert HTML extraction; duplicate/missing/unsupported schema rejection; text injection rendered literally; invalid URL rejected; stable keys; no observed external requests from synthetic script/img/iframe/stylesheet/refresh markup. The environment restricts navigation, so this is not proof of network behavior on a normal origin.
- UI with memory provider and mock secure-context crypto: import two guides; duplicate detection; sorting/search; checkboxes and section persistence across library reopen; independent progress; compatible update retains marks; incompatible update rejected without replacement; rename; cancel/confirm deletion.
- Local private sample (never copied to Git/CI): extraction and rendering succeeded for every supported section; 5 routes, 10 sections, 23 progress keys, 9 collections. Counts only. This verifies parser/renderer compatibility, not factual accuracy of guide content or identical presentation.
- file:// and loopback HTTP navigation both failed with ERR_BLOCKED_BY_ADMINISTRATOR. Actual IndexedDB reload, revision conflicts and production CSP remain unverified here; the test script has a normal-origin mode with loopback HTTP server to run elsewhere.

## Scope and known gaps
- Supported data: schema v1, overview, routes/steps/endings, collections, calendar, cast, sources, glossary, spoiler controls. Original HTML-specific route graph/investigation section, original CSS, JSON editor, in-guide search and legacy progress import not yet implemented. Unsupported fields are retained in original bytes but not rendered.
- Data-only import requires explicit unique checkpoint IDs and ASCII stable IDs, max 2 MiB. Incompatible update (removed old keys) rejected; new identity imported separately. No automatic detection of semantic change under unchanged IDs.
- The prototype stores state and original bytes in distinct fields of one IDB record to simplify transactions; no actual IDB confirmation test passed locally.
- Last section and spoiler setting stored; scroll and automatic resume pending M3. No backup, SW, manifest, deploy or physical Android test yet.
- M1 real-origin acceptance and M2 review remain pending. PR is not a release, not merged. Never use private guides in CI.

## Reproduce
From repository root: python -m pip install playwright==1.57.0; python -m playwright install chromium; python tests/test_data_only.py. Optional --dom-only uses a deliberately nonpersistent test provider. For manual test run python -m http.server 8000 --bind 127.0.0.1 and open http://127.0.0.1:8000/.
