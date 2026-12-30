# Testing report: frontend (test hardening, 2026-12-30)

Branch `test/hardening-mutation-fuzz` (cut from local `main` at a4865ff). This branch changes only
tests, test helpers, the test config and this report. No product source was changed.

## Scope and how to run

| What | Command |
|---|---|
| Unit suite (vitest + jsdom) | `npx vitest run` (or `npm run test:run`) |
| Fuzz suites only | `npx vitest run src/tests/fuzz` |
| Mutation harness | `node scripts/mutation/run.mjs` (all cases) or `node scripts/mutation/run.mjs M03 M17` |
| Type check | `npx vue-tsc --noEmit` |

Fuzz environment variables:
- `FUZZ_ITERATIONS`: iterations per target. The default is 200. Component and graph targets run a quarter of it.
- `FUZZ_SEED`: the PRNG seed (mulberry32). The default is `0x5eed2026`. Every fuzz failure message includes
  `FUZZ_SEED=<n> iteration=<i> input=<…>`, so you can reproduce a failure by exporting that seed.
- `FE_TEST_NETWORK_LOG=1`: prints each real network request the new network block stopped. Use it to find
  which test made the request.

The mutation harness (`scripts/mutation/run.mjs`, cases in `scripts/mutation/cases.mjs`) works like this:
- It refuses to start if a target source file has uncommitted changes.
- It checks that each case's `from` text occurs exactly once.
- It applies one mutant at a time and runs only that case's test files, with `FUZZ_ITERATIONS=60`.
- It restores the original bytes in a `finally` block and on SIGINT, SIGTERM and SIGHUP.
- At the end it checks that `git diff` on the target files is empty.
- It exits 1 if any mutant survives.

## Baseline vs after

| | Test files | Tests passed | Failed | Skipped | Unhandled errors | `vitest run` exit |
|---|---|---|---|---|---|---|
| Baseline (main + the user's uncommitted ShareTabMedia edits) | 147 | 1500 | 0 | 0 | **55** | **1** |
| After | 155 | 1542 | 0 | 0 | 0 | 0 |

Conditional gates. Both ran here, but in a fresh checkout they would skip without saying so:
- `PdfViewerFontAssets.test.ts:139` uses `it.runIf(existsSync('public/pdfjs'))`. It needs `npm run dev` or
  `npm run build` to have staged the pdf.js assets first (`scripts/copy-pdfjs-assets.mjs`).
- `notificationKinds.test.ts:36` uses `it.skipIf(!existsSync(<discussion_service source>))`. It needs the
  sibling `discussion_service` checkout.

Not run: the `e2e/*.mjs` and `e2e/*.ts` browser scripts. They need the live stack, which is stopped and was
left stopped. `e2e/share-regular.mjs` is untracked user work and was not touched.

## Short-circuit findings

| # | File:line (original) | Problem | Fix |
|---|---|---|---|
| 1 | Suite-wide: `FileDetailsDrawer.test.ts:59-64` | The `shareService` mock is `{ provenance: vi.fn() }`, and only the provenance describe gave it a value. Every other describe raised an unhandled `Cannot read properties of undefined (reading 'then')` (44 of them). All tests showed green, but `vitest run` **exited 1**, which hides a real failure in the noise. | File-level `beforeEach` sets `provenance.mockResolvedValue({})`. The provenance describe still overrides it per test. |
| 2 | `views/DashboardDivisions.test.ts:54-55` | The `ReviewsInbox` and `SharingInbox` stubs were template-only. `DashboardView` calls `reviewsPanel.value?.load()`, which raised 11 unhandled TypeErrors (also counted in the exit 1). | The stubs now expose `load()`. |
| 3 | Suite-wide (about 16 files) | **Tests were not hermetic.** Every mount using `useCapabilities` fired 7 real XHRs (`/csai/v1/capabilities`, `/share/v1/links`, `/discuss/whoami`, …) at jsdom's origin, `http://localhost:3000`. That is the Vite dev server's port, and the dev server proxies those paths to the live services. With the stack down they failed (the `AggregateError` stderr noise) and the services read as absent. With `npm run dev` running they would have answered, and capability-dependent assertions would have measured the developer's stack. | New `src/tests/setup/blockNetwork.ts` (registered as `test.setupFiles` in `vite.config.ts`). An un-mocked XHR now fails as a network error and an un-stubbed `fetch` rejects, deterministically and without opening a socket. `src/tests/meta/blockNetwork.test.ts` proves it against a server that **is** listening (0 hits). That test fails if the setup file is removed (verified). |
| 4 | `components/AccountEmailTemplateLabels.test.ts:61` | `for (b of findAll('.subtabs button')) expect(...)` was vacuous over an empty list. | Asserts there is at least one button first. Verified it fails with a wrong selector. |
| 5 | `components/FolderFieldPath.test.ts:95` | "does not display a bare uuid": the loop over `boxes(w)` passes when nothing is rendered. | `expect(boxes(w)).toHaveLength(2)` first. Verified it can fail. |
| 6 | `components/MediaLanding.test.ts:75` | "sends no credentials and no bearer": the loop over `calls` passes when no request was made. | Asserts at least 2 calls (peek and session). Verified it can fail. |
| 7 | `services/shareStatus.test.ts:52` | The source-tree scan for ad-hoc status strings passes when the walk root is wrong and it scans 0 files. | Asserts more than 20 files were scanned. Verified it fails with a wrong root. |
| 8 | `help/registry.test.ts:21` | "every topic has the frontmatter": the loop over `allTopics()` passes on an empty registry. | Asserts more than 5 topics. |
| 9 | `views/DashboardDivisions.test.ts:177` | The loop over the RouterLinks' `to` values passes with no links. | Asserts at least one link. Verified it fails with a wrong component name. |

A static sweep (TypeScript AST) of all 147 files found:
- 0 `expect(x)` calls with no matcher.
- 0 un-awaited `.resolves` / `.rejects`.
- 0 tests with no assertion.
- 57 assertions inside loops or `try` blocks. These were reviewed by hand: the 6 above were vacuous. The rest
  iterate over literal arrays or are guarded by a preceding length or `toEqual` assertion. The `try` blocks
  are `try/finally` cleanup, not swallowed errors.

This sweep is now a permanent test, `src/tests/meta/testLint.test.ts`. It includes a self-check proving it
detects each shape.

Remaining stderr noise (not counted as errors): 8 jsdom `Not implemented: navigation` messages. They come from
tests where the code under test assigns `window.location.href` (sign-in hand-offs). They are benign and were
left alone.

## Mutation results

Final run: **28/28 killed, 0 survived**. The source tree was clean afterwards.

| id | file | mutation | killed by | result |
|---|---|---|---|---|
| M01 | utils/redirect.ts | the guard accepts `//host` | redirect.test | killed |
| M02 | utils/permissions.ts | `canDo` `>=` becomes `>` | permissions.test | killed |
| M03 | utils/permissions.ts | `cut` allowed to plain users | permissions.test | killed |
| M04 | utils/permissions.ts | decode-only bits (ERASE) become grantable | permissions.test, AclEditor.test | killed |
| M05 | utils/tenantHost.ts | reserved labels read as tenants | tenantHost.test | killed |
| M06 | utils/tenantHost.ts | `<tenant>-<iface>` no longer split | tenantHost.test | killed |
| M07 | stores/auth.ts | `system_admin` is no longer admin | auth.test, router-system-access | killed |
| M08 | stores/auth.ts | `hasRole` becomes case-sensitive | auth.test, router-system-access | killed |
| M09 | router/index.ts | admin gate uses `some` → `every` (an empty list admits all) | router-system-access | killed |
| M10 | router/index.ts | `signedout=1` ignored | router-signed-out | killed |
| M11 | router/index.ts | sign-in origin `/login` cycle | router-signed-out | killed |
| M12 | router/index.ts | unauthenticated user reaches protected routes | router-signed-out, router-system-access | killed |
| M13 | services/serverBusy.ts | retry cap off by one | serverBusy.test | killed |
| M14 | services/serverBusy.ts | POST/PUT retried on 503 | serverBusy.test | killed |
| M15 | utils/lastTenant.ts | remembered non-member tenant chosen | lastTenantPerUser.test | killed |
| M16 | utils/lastTenant.ts | MAX_USERS cap dropped | lastTenantPerUser.test, storage.fuzz | killed |
| M17 | utils/tokenStorage.ts | tenant list read for any user (the 1.9.96 leak) | tokenStorage.test, auth-tenant-list-per-user | killed |
| M18 | utils/folderPath.ts | depth bound dropped (a cycle never ends) | folderPath.test | killed (by timeout: the test hangs on microtasks rather than failing in 5 s) |
| M19 | utils/fileRefs.ts | file-name label not escaped | fileRefs.test | killed |
| M20 | utils/systemRoles.ts | exact match becomes substring | systemRoleSuppression.test | killed |
| M21 | components/ShareTab.vue | follow-link URL with `user:pass@` accepted | **survived at first**. Killed by the new ShareTabFollowLinks credentials tests and shareTab.fuzz | killed |
| M22 | components/ShareTab.vue | non-http(s) schemes accepted | ShareTabFollowLinks, shareTab.fuzz | killed |
| M23 | components/ShareTab.vue | recipients not lower-cased | ShareTab.test | killed |
| M24 | utils/format.ts | formatSize unit index uses `ceil` | format.test | killed |
| M25 | services/serverBusy.ts | negative Retry-After accepted | **survived at first**. Killed by a new serverBusy.test case and parsers.fuzz | killed |
| M26 | utils/tenantHost.ts | IPv4 literal read as a tenant | tenantHost.test, parsers.fuzz | killed |
| M27 | utils/format.ts | truncateMiddle one character too long | format.test, parsers.fuzz | killed |
| M28 | utils/permissions.ts | decodePermissions invents bits | permissions.test, parsers.fuzz | killed |

Tests added to kill the first-run survivors:
- `ShareTabFollowLinks.test.ts`, describe "follow-link addresses with credentials": 3 cases.
- `serverBusy.test.ts`, "does not take a negative number of seconds at face value".

## Fuzz targets

All of these are in `src/tests/fuzz/`, with the shared generator in `prng.ts`. They passed at the default seed
and at seeds 1, 2, 3, 99 and 12345, with up to 2000 iterations.

Every target mixes in the shared out-of-range pool:
- negatives, 0 and -0
- 2^31, 2^32, 2^53+2, 2^63, 2^64, MAX_VALUE
- NaN and ±Infinity
- `''`, a 100k-character string, NUL bytes, lone surrogates
- `../`, `%2e%2e`, absolute paths, `//host`, `/\host`
- `javascript:` and `data:` URLs, HTML injection
- Cyrillic and fullwidth homoglyphs, bidi and zero-width characters
- wrong types (null, arrays, objects, functions, bigint, symbol) and JSON nested 200 to 5000 deep

| Target | Iterations | Out-of-range inputs specific to this target | Property | Result |
|---|---|---|---|---|
| `safeRedirect` | 200 + about 90 fixed | wrong types, `//`, schemes, traversal | returns either the input (a single-slash path) or `/dashboard`, never a scheme | pass |
| `tenantFromHostname` | 200 + 200 | IPv4, `[::1]`, trailing dot, reserved labels, hyphens, homoglyphs | null, or a non-empty lower-case first label that is not reserved, not numeric and has no dot | pass |
| `formatSize` | 200 | negatives, NaN, -Inf, 1024^k boundaries | `<n> <B..TB>` with n < 1024.05, round-trips within 5% | pass (≥1 PB is pinned as B1) |
| `truncateMiddle` | 200 | max 0, 1, -1, NaN, Infinity, 2^53 | length = max for max ≥ 2, head and tail taken from the input | pass |
| `parseRetryAfter` | 200 | `-1`, `1e400`, NaN strings, wrong types, past and future dates | always finite and ≥ 0, delta-seconds round-trip | pass |
| `formatVersionMinute` / `Timestamp` / `versionFilename` | 200 + 200 | month 13, all-9s, trailing junk | valid names give the exact local minute; anything else gives a non-empty string | pass |
| `extractFileRefUids` / `linkifyFileRefs` | 200 + 200 | hostile file names (`<script>`, quotes) | uids are hex and unique; no markup escapes from a name | pass |
| `decodePermissions` / `canDo` | 200 + 200 | negative and huge masks, `__proto__`/`constructor`, homoglyph levels | bits round-trip; unknown action or level fails closed; access is monotonic in level | pass |
| `sortFiles` | 200 | NaN and ±Inf sizes and dates | a permutation, folders first, input not mutated, sizes ordered | pass |
| `looksLikeUid`, `withoutSystemRoles` | 200 each | trailing `\n`, padding, case variants | only a canonical uuid matches; only the exact `file_services` role is dropped | pass |
| lastTenant (model-based MRU of 8) | 20 sequences × 30 operations | hostile users (100k-char, `\0`, surrogates), corrupt and deep stored JSON | matches the model, at most 8 entries, no plain-text emails stored, never throws | pass |
| `chooseTenant` | 200 | non-member remembered tenant | the result is always a member | pass |
| `tokenStorage.getTenants` | 200 + 200 | other user, case and whitespace variants, hostile JSON | returned only to the same normalised user, strings only | pass |
| `resolveFolderPath` (random parent graphs) | 50 graphs | self-loops, cycles, dangling parents, hostile uids | ≤ 64 stat calls, settles, cached result equals fresh on acyclic graphs | pass |
| ShareTab follow-link URL | 50 + about 90 fixed | credentials, schemes, `//host`, 100k-character URL, NUL | Create is enabled exactly when the address is a credential-free http(s) URL | pass |
| ShareTab recipients | 50 mounts | separators, unicode, 500-character tokens | sent lower-cased and separator-free, in order | pass |
| router `authGuard` | 200 | hostile paths and redirects, look-alike role names | signed out never reaches a protected route; a non-admin never reaches an admin route unless named; the `/login` bounce lands only on a single-slash path; every branch exercised | pass |

## Product bugs found

Each was pinned in `src/tests/fuzz/knownBugs.test.ts` as a strict `it.fails`. Each was checked to fail for the
stated reason, not for a test mistake. All five are now fixed: see "Resolved (fix/hardening-findings)" below.

| id | Bug | Impact |
|---|---|---|
| B1 | `formatSize` has no unit past TB, and the index is never clamped. `1024^5 - 1` already renders `"1.0 undefined"` because of float rounding, and 2^63 renders `"8.0 undefined"`. | Cosmetic, but any PB-scale total (usage, folder sizes) shows "undefined". |
| B2 | `safeRedirect` accepts `/\evil.example` and `/<TAB>/evil.example`. The WHATWG URL parser resolves both to `https://evil.example/`. | Not exploitable today: every caller hands the result to vue-router, which prefixes the current origin (checked in jsdom; it lands on NotFound). It violates the guard's documented "never protocol-relative" contract, and a single `window.location` caller would make it an open redirect. |
| B3 | `tokenStorage.getTokens()` calls `JSON.parse` on `fileengine_auth` with no try. A corrupt value throws from `getAccessToken()`, and `useAuthStore()` itself throws because `state()` reads it. | The SPA cannot create its auth store (blank app) until someone clears storage by hand. |
| B4 | `lastTenant.readCookie()` calls `decodeURIComponent` outside the try. A malformed `fe_last_tenant` cookie (`%E0%A4%A`) makes `getLastTenantFor` throw `URIError`. | The cookie is scoped to the parent domain, so any sibling subdomain can set it. The throw breaks the sign-in hand-off. |
| B5 | ShareTab "Limit downloads" sends whatever count is typed. The `min=1 max=100` input attributes are not enforced. **A count of 0 is sent as `max_uses: 0`, which is the server's "unlimited" sentinel.** | A user who asked for a limited link gets an unlimited one. Negative and >100 counts are also sent as typed (the server is the only backstop). |

## Remaining gaps and recommendations

- `folderPath` with the depth bound removed (M18) hangs the test instead of failing it, because the walk
  starves the event loop on resolved microtasks. A cycle test that awaits with an explicit bound (for example
  a `Promise.race` with a timer) would turn that into a clean failure.
- The two conditional gates (pdf.js staging and the sibling discussion repo) skip silently in a fresh
  checkout. Consider having CI run the staging step first, or fail when the gate is closed.
- `vue-tsc --noEmit` reports 4 errors that already existed before this branch (3 in test files and one unused
  import in `LoginView.vue`). None are in files added here.
- The `e2e/` scripts were not run because they need the live stack.
- Small observation, not pinned: `truncateMiddle` can split a surrogate pair at the cut (an emoji next to the
  ellipsis becomes a lone surrogate).

## Resolved (fix/hardening-findings)

Branch `fix/hardening-findings` (from `main` at ad94e5d). Every `it.fails` pin in `knownBugs.test.ts` is now an
ordinary test asserting the correct behaviour, with extra cases; no pin was deleted.

| id | Fix |
|---|---|
| B5 (top priority) | `src/components/ShareTab.vue`: with **Limit downloads** ticked, the count must be a whole number from 1 to `MAX_USES_CAP` (100, share_service's default `SHARE_MAX_USES_CAP`). Anything else (0, negative, fractional, over 100, empty) shows a field error (`data-test="uses-budget-error"`), disables Create, and `create()` itself refuses. Unticked still sends `max_uses: 0` (unlimited). Help text in `src/help/content/share-links.md` now states the 1 to 100 bound. |
| B2 | `src/utils/redirect.ts`: `safeRedirect` also refuses any backslash, whitespace or C0/DEL control character, so `/\\host` and `/<TAB>/host` give `/dashboard`. |
| B3 | `src/utils/tokenStorage.ts`: an unparseable or non-object `fileengine_auth` reads as signed out and is cleared through `clearTokens()`. That also drops the tenant pin and the PKCE verifier, which is right for "signed out". |
| B4 | `src/utils/lastTenant.ts`: `readCookie()` catches the `URIError` from a malformed escape and returns null ("nothing remembered"). It then falls back to localStorage, as an absent cookie does. |
| B1 | `src/utils/format.ts`: the units run to YB and the index is clamped to `[0, last]`. Past YB the number grows (`"…YB"`), sub-byte values no longer index `-1`, and `Infinity` reads `"0 B"` like NaN. |

Tests:
- `knownBugs.test.ts` went from 6 to 18 tests. The new ones cover each bad count, the inclusive bounds 1 and
  100, an empty box, unticked = `max_uses 0`, non-object tokens, and more redirect forms.
- `parsers.fuzz` now checks `formatSize` over [1, 1023 YB], and checks that the `safeRedirect` output resolves
  to the same origin under the WHATWG URL parser.
- New `shareTab.fuzz` property: Create is offered exactly when the count is a whole number from 1 to 100, and
  that number is the one sent.

Mutation:
- New mutants M29 to M34, one or two per fix.
- M24's `from` text was retargeted to the clamped expression.

Results after:
- `vitest run`: 155 files, 1554 passed, 0 failed, 0 unhandled errors, exit 0.
- Fuzz: passed at seeds 1, 99 and 12345 with `FUZZ_ITERATIONS=1000`.
- `vue-tsc`: the same 4 errors as before, none new.
- Mutation: `node scripts/mutation/run.mjs` 34/34 killed, 0 survived; source tree clean afterwards.

Integration suites: the frontend has no DB, Redis, LDAP or S3-backed suites. Its only live tests are the
`e2e/` browser scripts. They need the FileEngine services, which are still stopped (and must stay stopped), so
they were not run.

### Deploy notes

- The SPA now refuses a chosen download count above 100 on its own. If production sets `SHARE_MAX_USES_CAP`
  to something other than 100, the UI and the server disagree:
  - With a higher cap, or `0` for no cap, users can no longer pick counts above 100 in the UI.
  - With a lower cap, the server still rejects the count, as it did before.
- The cap is not in `/capabilities`, so the UI cannot learn it. Before deploying, check `SHARE_MAX_USES_CAP`
  in the share_service environment.

### Decisions needed

- Should share_service expose `max_uses_cap` in `/capabilities` so the UI follows the deployment cap? I
  recommend yes. It is additive and backwards-compatible, and until then the UI keeps the hard-coded 100.

### Still open (not pinned)

- Drop-box "How many files" (`max_files`) has no client-side bound check. The server is the backstop. It was
  left alone because it is outside B5's scope and its server bounds differ.
- The folderPath M18 timeout-kill, the conditional gates, and the `truncateMiddle` surrogate split are as
  listed above.
