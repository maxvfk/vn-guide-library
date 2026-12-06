# M1 — capability probe and gate result (2026-12-07)

## Decision: NO-GO for active imported HTML / incomplete M1

The prototype established that an opaque-origin iframe can execute JS with a synthetic synchronous Storage shim. It did not establish the full privacy/security contract, acknowledged persistence, or compatibility. Do not start M2 implementation under the active viewer architecture or release this probe as a product.

## Actual tests

Environment: desktop headless Chromium 144.0.7559.96 via Python Playwright, host document about:blank (opaque/null origin). The browser process required --no-sandbox in this container; this flag concerns process isolation, not the tested HTML iframe sandbox. Never treat this as production hardening.

- Synthetic sandbox="allow-scripts" with no allow-same-origin: reading native localStorage and parent.document.title both raised SecurityError.
- Object.defineProperty(window, 'localStorage', ...) using Map: read old, wrote new, read new. Minimal shim only; no IDB/bridge durability, full Storage API, concurrency, or host-origin data test.
- With a restrictive CSP meta policy, iframe navigated itself from about:srcdoc to about:blank#synthetic-navigation. This proves self-navigation is possible, not that an HTTP request was sent.
- HTTP localhost fixture attempt failed at the host navigation itself: net::ERR_BLOCKED_BY_ADMINISTRATOR. A synthetic HTTPS navigation intercepted by Playwright also failed. Therefore network egress test, real HTTP-origin storage test and SW tests were not performed. Do not report the environmental network block as a product security control.
- Detached HTML template parsing found exactly one script#initial-guide[type="application/json"], parsed its JSON and checked the basic schema for a synthetic fixture. The synthetic executable script was not run. In a separate local-only invocation the owner's private sample passed the same extraction/schema checks; no sample bytes or specific content are in Git. These are extraction checks, not a fully validated renderer.

Reproduction: python tests/m1_probe.py (the two offline checks are combined in this file). On an unrestricted development machine, additionally run a loopback HTTP host and network sink on separate origins; assert requests at the sink, test self/top navigation, fetch, form, popups, workers, forged bridge messages and real host-origin storage. Physical Android remains untested.

## M1 acceptance status

| Criterion | Result |
|---|---|
| A: host isolation | Partial: parent DOM denied; true HTTP origin / other storage / SW not tested |
| B: storage bridge, durability, concurrency | Partial: synchronous shim only |
| C: section, scroll, spoilers | Not tested |
| D: negative security tests | Partial: self-navigation remains possible, egress not verified |
| E: dialog, import/export, links | Not tested |
| F: reproducibility, Android, decision | Partial desktop; Android pending; NO-GO for active viewer |

## Recommended alternative (proposed, requires owner approval under D-004)

Data-only adapter for the existing versioned guide format: extract inert embedded JSON, strictly validate and project known fields, store original HTML separately for export/update, render with application-owned JS/CSS and safe DOM APIs (textContent; no executable markup). Never execute imported scripts or attach arbitrary imported elements/styles. No arbitrary URLs, remote images or network requests during rendering; source links only via explicit user action with validation. Preserve route/checklist/collection/spoiler functions, identity/edition and stable progress keys. Restore position in the trusted renderer. Preserve the general visual style, not pixel-exact arbitrary HTML. Unsupported HTML: clear error and retain original file only if explicitly requested. Test inert parsing including hostile markup and external resource elements in a real browser; schema, XSS, persistence, updates and restore still need implementation/tests.

This changes D-003 (original interface fidelity and generic HTML compatibility) and D-004 (execution approach), so keep it a proposal until approved. It does not change local-first, GitHub data prohibition, provider abstraction, or end-user import workflow. No library implementation, PWA deployment or publication of private data in this PR.

References: [WHATWG iframe](https://html.spec.whatwg.org/multipage/iframe-embed-object.html), [MDN sandbox](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe).
