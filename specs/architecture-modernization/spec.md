# Architecture Modernization — Plan of Record

> **Spec format:** Single-document spec (requirements + design + tasks combined). One file per feature.
> **Status:** **In progress** (plan accepted 2026-12-11). P1-E, P1-T and P1-M slices are being implemented; P1-V remains blocked until P1-E is complete.
> **Source:** Critical architecture + UI review, 2026-12-11. All counts measured from non-test source files on that date.
> **Supersedes** (moved to `specs/archive/`, kept for history and detailed evidence):
> [codebase-quality-remediation](../archive/codebase-quality-remediation/spec.md) (open items R5, R7–R9, R11–R18),
> [expense-form-ux-improvements](../archive/expense-form-ux-improvements/spec.md) (open Req 2, 3, 7, 8, 9),
> [historical-analytics-enhancements](../archive/historical-analytics-enhancements/spec.md) (not started), and every
> cross-cutting item in [TECH-DEBT.md](../../docs/TECH-DEBT.md). The loose ends of
> [codebase-audit-2026-12](../archive/codebase-audit-2026-12/spec.md) are absorbed too.
> Each source item has a destination in the [Traceability Matrix](#traceability-matrix).

## How to Use This Spec

- **Single source of truth.** Architecture, code-quality, UX-debt and the feature tracks listed here are tracked
  **only** in this file. Status changes go in [Progress Tracking](#progress-tracking) and the [Slice Log](#slice-log).
- **New findings** are added to [Findings](#findings) and assigned to a phase. An item that is small (one PR or less),
  local and unrelated to any phase goes to `docs/TECH-DEBT.md` instead.
- **New feature specs** can still be written for work not listed here, but must state which phase they depend on and
  follow the [Slice Quality Gate](#slice-quality-gate-production-grade).
- **Every PR is a "slice"**: one row of one phase. A slice is not done until it passes the quality gate.
- Implement on `feature/<slice-id>-<short-name>` branches (for example `feature/p1e-billing-cycle-errors`).

## Introduction

The app outgrew its shape. It began as a monthly expense list and is now a personal-finance suite (Plaid bank import,
credit card cycles, loans and mortgages, investments, tax, anomaly detection), but it is still:

- **Frontend:** one page with 13 `*Modal.jsx` overlays (25 overlay sites) and a boolean-flag "router" in `ModalContext`,
  hand-rolled server state (refresh-trigger counters, 20 window `CustomEvent`s, `isMounted` flags), and components of
  1,300–1,900 lines with 20–44 `useState`s each.
- **Backend:** 87 service files in one flat folder (21 of them `plaid*`), a 3,311-line service, a 1,021-line controller,
  error handling by string-matching `error.message`, validation spread across controllers and services, three
  transaction mechanisms, and money stored as `REAL` and summed unrounded in SQL.
- **UI:** 40,610 lines of global CSS in 97 files, 1,663 hard-coded hex colours next to the token system, 96 distinct
  font sizes, 67 per-file dark-mode override blocks, and 8+ kinds of reminder banner competing for a 400px sidebar.

The program is staged so that **every PR ships on its own and production keeps working throughout**. There is no
big-bang rewrite.

### Quality Bar (overarching goal)

This is a personal, self-hosted expense tracker and will probably stay one. **It is held to the standard of software
sold to the public anyway.** "Only one household uses it" is never a reason to accept lower quality in any of these
areas:

| Dimension | What it means here |
|---|---|
| **Robust** | No data loss or partial writes, ever: atomic multi-step writes, safe backup/restore, graceful shutdown. Every failure produces a clear state the user can recover from, never a blank panel or a silent wrong number. Bad input is rejected at the edge. |
| **Secure** | Secure by default even on a LAN: the password gate, auth on every route, no secrets in logs or URLs, hardened uploads and file paths, least-privilege container, dependencies kept patched. The threat model assumes the app could one day be reachable from outside the LAN. |
| **Performant** | Fast on 20+ years of real data, not on test fixtures: interactive views under ~200 ms, analytics under 500 ms, a small up-front bundle. Measured on a copy of production data, never assumed. |
| **Usable** | Clear navigation, consistent components, keyboard and screen-reader accessible, works on a phone, light and dark themes both finished. Destructive actions can be undone, and errors say what happened and what to do. |
| **Maintainable** | Code a competent engineer new to the repo can read, change and trust (see the code standard below). |

#### Code standard (no "AI slop")

Code is written to be read. A slice fails review (G3/G5) on any of these:

- **Logical structure.** One responsibility per function and file. Names say what things are and do, in the domain's
  words (`statementBalance`, not `data2`). Control flow reads top to bottom; early returns instead of deep nesting.
- **Comments explain *why*, not *what*.** Comment non-obvious intent, constraints, invariants, workarounds and the bug
  a line prevents. Don't narrate the code (`// increment counter`), restate the function name, leave changelog
  comments (`// changed for issue 123`, `// new:`), or leave commented-out code. Public functions in shared modules get a
  short JSDoc covering purpose, units (dollars or cents, local or UTC) and what they throw.
- **No speculative code.** No unused parameters, options, abstraction layers or "future-proof" hooks; no wrapper that
  only forwards a call; no helper used once that is harder to read than the inline code. Delete dead code rather than
  keeping it "just in case".
- **No defensive noise.** Don't add `try/catch`, null checks or fallbacks for states that can't happen. Validate at the
  edge (P1-V) and trust the types inside. Never swallow an error to make something "not crash".
- **No duplication.** Search for an existing helper (`utils/`, `shared/`, primitives) before writing a new one. Two
  copies of a rule are a bug waiting to happen.
- **Consistent with the repo.** Follow the established pattern for the layer (`asyncHandler` + `fail()`, query hooks,
  primitives, tokens). A new pattern needs a reason in the PR and a plan to migrate the old one.
- **Tests that test behaviour.** Assert outcomes a user or caller relies on, not implementation details or mocks
  returning what they were told to return. No snapshot dumps, no tests that restate constants.
- **Proportionate.** The diff is as small as the change allows. Verbose boilerplate, repeated explanations, and
  generated-looking uniform blocks get simplified before review.

### Goals

1. Money is correct by construction, not by convention.
2. One way to fail a request, one way to validate it, one way to run a transaction.
3. Server state lives in one cache that SSE invalidates. There are no hand-rolled refresh triggers.
4. Every area of the app has a URL. Back, refresh and bookmarks work.
5. One design system: semantic tokens, shared primitives, scoped CSS. Dark mode comes free with the tokens.
6. Backend domains with enforced boundaries; side effects (audit log, SSE, notifications) decoupled from mutations.
7. Every slice leaves its area at the [Quality Bar](#quality-bar-overarching-goal) (enforced by the quality gate), and
   CI ratchets prevent regression.

### Non-goals

- No new infrastructure: SQLite stays, the single Docker image stays, no queues and no microservices.
- No feature work hidden inside refactors. A behaviour change and a refactor never share a PR. (Feature-track
  slices in Phase 7 and the UX requirements named in P3 slices are behaviour changes and ship as their own PRs.)
- No full TypeScript rewrite. Types arrive gradually (Phase 6) and are optional.

---

## Slice Quality Gate (production grade)

Every slice runs G1–G7 in order. The PR description records the evidence (A0.3 adds a PR template with this checklist).
A slice that can't meet a step is split or stays blocked. **The gate is never waived to make a slice fit.**

### G1 — Scope and baseline (before writing code)

1. Read every file the slice touches **in full**, plus its siblings in the same flow (manager → banner → modal;
   route → controller → service → repository). List the callers of everything that will change (grep the symbol).
2. Check that existing tests cover the behaviour being preserved. Where they don't, add **characterization tests
   first, in their own commit**, and confirm they pass before the change.
3. Record the baseline numbers that apply to this slice:

   | Slice touches | Baseline to record |
   |---|---|
   | Anything | `report-arch-metrics` output and lint warnings for the touched files |
   | Backend read path | p50/p95 latency and query count on a copy of production data, or synthetic-only data when explicitly authorized by the user; document production-volume limits |
   | Backend write path | Rows written, activity-log/domain events emitted, SSE broadcasts |
   | Frontend page/component | `vite build` chunk sizes (`check-bundle-size`), React Profiler commits for the main interaction, request count on open |
   | CSS | Lines and hex/`!important`/dark-block counts for the touched files |

### G2 — Implement

- Only the slice's tasks. Anything else found goes into the Slice Log under **Found, not fixed** with a destination
  (an item ID in this spec, or TECH-DEBT). The PR is never widened to absorb it.
- Refactor slices: **zero assertion changes** to existing tests. Behaviour slices: tests change only where the
  behaviour is meant to change, and the PR says which.

### G3 — Self-audit (run the `expense-tracker-audit` skill on the diff and its siblings)

Go through every row and write N/A where a row doesn't apply. Each row lists checks this repo has actually missed.

| Area | Checks |
|---|---|
| Correctness | Money via `toCents`/`round2`/`ROUND(…,2)`; `parseFloat(null)` and `-Number('')` guards; dates built with `+ 'T00:00:00'` and day clamped to month length; calendar-valid dates (not only `DATE_RE`); carried-forward rows without `id` |
| Errors | `asyncHandler` + `fail()`; no `error.message` matching; no controller `catch`; DB constraint errors through `errorHandler`; no internal text leaked in 5xx |
| Data and DB | Parameterized SQL only; multi-step writes in the canonical transaction (P1-T); conditional state moves check their result (`UPDATE … WHERE status=…` returned a row) and undo on failure; schema changes touch migration + `schema.js` + test DB |
| Security | Auth applies to new routes (`PUBLIC_ENDPOINTS` untouched unless intended); body limit in `config/requestLimits.js` for large payloads; file paths through `utils/fileStorage`; no secrets in logs; `security-review` agent for auth, upload, file, SQL, Plaid, backup changes |
| Performance | No unbounded `findAll()`; no `strftime` in `WHERE`; no N+1 or per-item full-table reload; independent awaits run in parallel; frontend: no duplicate requests for one resource, no O(n×m) loops in render, memoization only where measured |
| Frontend state | Form state resets when the entity changes; queries keyed by every input; mutations invalidate **every** affected key; no stale closure (real deps array read) |
| Events and sync | Every mutation emits its domain event (activity log + SSE); no double logging (controller **and** service); new entity types routed in `useDataSync`; a second tab refreshes (checked by hand) |
| Accessibility | Keyboard parity for every clickable element (`e.target !== e.currentTarget` guard on nested interactive rows); accessible names on icon buttons; `aria-invalid`/`aria-describedby` on fields; tab roles; status not shown by colour alone; focus moves into dialogs and comes back when they close |
| UI and theme | Tokens only (no raw hex); both themes on a **production build** (`vite build` + `vite preview`; the `light-dark()` pitfall); dark audit script finds 0 elements with r, g, b > 200; layout checked at 375, ~800 and 1280px and at the real container widths (audit skill §2a); no global class-name collisions |
| Observability | `backend/config/logger.js` / frontend `createLogger` only; errors logged with context once, not at every layer |
| Code standard | Re-read the whole diff against the [code standard](#code-standard-no-ai-slop): names, structure, comments explain *why* (no narration, changelog or commented-out code), no speculative or defensive noise, no duplicated helpers, tests assert behaviour. Rewrite anything a reviewer would have to puzzle over |
| Public-grade check | Would this be acceptable in a product sold to the public? Check the five [Quality Bar](#quality-bar-overarching-goal) dimensions the slice touches, and record any gap as a finding rather than shipping it silently |
| Docs | `docs/features/*`, `API_DOCUMENTATION.md` endpoint table, `DATABASE_SCHEMA.md`, user guide, and this spec's progress |

### G4 — Optimize and simplify

1. Compare against the G1 baseline. **No regression** in latency, query count, bundle size, re-renders or request count
   without a written justification in the PR. Improvements are recorded.
2. Delete what the slice made dead: exports, endpoints, CSS selectors, `ModalContext` flags, shims past their release,
   tests of deleted code. Check with grep (and the build for CSS) instead of assuming.
3. The touched area should end up **smaller or simpler**. If it grew, the PR explains why.
4. Lower `arch-budget.json` and the lint ratchet by what the slice removed.

### G5 — Independent review

- Ask the reviewer to check the code standard explicitly (readability, comments, speculative or duplicated code), not
  only bugs. A readability finding is a Medium.
- Run the `code-review` agent on the branch diff, and `security-review` where G3 says so. Fix every High and Medium
  finding. Record Low findings as accepted (with a reason) or logged (with a destination).
- **Verify each finding by reading the source before acting** (audit skill §2: reviewers produce false positives on this
  repo).

### G6 — Verify

- The narrow test suite for the touched area. When shared code changed (`shared/`, contexts, `db.js`, `errorHandler`,
  primitives), also the tests of its consumers. The full suites run in the PR's CI, not locally.
- `npm run lint`: zero new warnings; ratchet values lowered where the slice cleared them.
- New or changed routes are tested **through `server.js`** (real middleware, body limits, auth), not only through the
  router.
- UI slices: production build, both themes, three widths, keyboard-only pass of the main flow.
- Phase-exit slices: staging on a copy of production data (see the phase exit gate).
- **After the PR is open:** CI green **and** every PR review, inline comment and code-scanning (CodeQL) result read and
  answered: fixed, or dismissed with a reason checked against the source. A slice isn't done while one is unanswered.
  (Added 2026-12-11 after a CodeQL comment on #632 was missed.)

### G7 — Record

- PR description: gate checklist, baseline → after numbers, review results, and found-not-fixed items.
- This spec: Progress Tracking row, a Slice Log entry, and the Baseline Metrics table if a metric moved.
- If the slice confirmed a new bug pattern or disproved a reviewer claim, add it to the audit skill
  (`.github/skills/expense-tracker-audit/SKILL.md`) so the next slice's G3 checks for it.

### Phase exit gate

A phase is done only when:

1. Its end-state ACs hold and its lint rules / Stylelint rules / budget metrics are at their target and set to `error`.
2. A **full** `expense-tracker-audit` run over the phase's area (not diff-scoped) finds no High/Critical issues.
3. A release is cut and deployed to **staging on a copy of production data**, and the key flows of that area are checked
   by hand in a real browser (both themes, mobile width).
4. Production is promoted, and the nightly checks are green for 2 consecutive nights.
5. A short retro goes into this spec: what the gate caught, what it missed, and whether a G3 row should be added.

---

## Findings

Severity is about impact on correctness and on the cost of change, not on style.

| ID | Finding | Severity | Evidence | Phase |
|---|---|---|---|---|
| F1 | Money is `REAL`, and SQL aggregates are unrounded | **High** | 37 money-like `REAL` columns in `backend/database/schema.js` (e.g. L28); 72 SQL `SUM(` in repositories and services not wrapped in `ROUND`; `utils/money.js` is opt-in | P1-M |
| F2 | HTTP status decided by error text | **High** | 119 `error.message` matches and 314 `res.status(400)` in controllers; `billingCycleController.js` L209 maps `UNIQUE constraint failed` | P1-E |
| F3 | No request validation layer | **High** | No validator dependency; `utils/validators.js` has 4 helpers; checks duplicated across controllers and services | P1-V |
| F4 | Transaction boundaries and multi-step writes are not uniformly safe | **High** | The managed-connection operation gate prevents unrelated reads/writes from entering a request transaction; the two raw request transactions now use the canonical helper. `_createSingleExpense` still has a non-atomic path when called without a connection; remaining adopters still need migration. | P1-T |
| F5 | Server state managed by hand | **High** | 23 API modules, 26 hooks, 20 `CustomEvent`s, refresh-trigger counters (`App.jsx` L55), `/api/plaid/status` fetched by 4 hooks, "stale until reopened" screens | P2 |
| F6 | Silent fetch failures | **High** | `catch` blocks that log (now through `createLogger`) but set no error state, so panels go empty or stale (SummaryPanel, TaxDeductible, SharedDataContext, analytics views; R7 list). Only 1 raw `console.*` remains | P2.4 |
| F7 | No routing; `ModalContext` is a boolean-flag router | **High** | `ModalContext.jsx` L6–L20; `initialTab` payloads instead of URL params; no deep links; every modal toggle re-renders all consumers | P3 |
| F8 | Mega-components | **High** | ~~`BackupSettings` 1,861 lines~~ (dead, deleted 2026-12-12); `LoanDetailView` 1,732 / 24; `ExpenseForm` 1,643 / 21; `TaxDeductible` 1,597; `ExpenseList` 1,401; `FinancialOverviewModal` 1,374 / 44; `FixedExpensesModal` 1,010 / 28 | P3 |
| F9 | Design system not enforced | **High** | 1,663 hex vs 9,801 `var(--`; 96 font sizes; 49 radii; ~441 button-like classes; 71 `!important`; z-index up to 10000; 281 kB global CSS with dead selectors | P4 |
| F10 | Dark mode bolted on per file | Medium | 67 `[data-theme='dark']` blocks; palettes shipped without dark values | P4 |
| F11 | Responsive rules copy-pasted | Medium | 268 `@media` over ≥10 ad-hoc breakpoints; mobile overflow < 360px (`MonthSelector`) and on portrait tablets (expense table) | P4 |
| F12 | Information architecture: alerts, no overview | Medium | Month list + sidebar cards + 8 banner types; 10 destinations behind header buttons | P3 |
| F13 | Accessibility gaps outside modals | Medium | Icon-only buttons named by `title`; form errors not linked to inputs; tabs without roles; colour-only budget status; inconsistent loading and success feedback | P4-A / P3 |
| F14 | Index-based list keys | Medium | 20 `key={index}` in 13 files, 8 high-risk (mutable, reorderable) sites | P3/P4-B |
| F15 | Blocking browser dialogs, no undo | Medium | 11 `window.confirm` (backup restore ×2, Plaid/bank ×5, investments ×2, loan payments, notifications) | P3.C |
| F16 | Flat service layer, no boundaries; repository boilerplate | Medium | 87 services in one folder; 5 controllers import repositories; 10 services run raw SQL; ~40 repositories repeat the callback→Promise wrapper | P5-D |
| F17 | Logic in controllers and mega-services | Medium | `billingCycleController` 1,021; `anomalyDetectionService` 3,311; `expenseService.createExpense` mixes validation, future months, balances and logging; `expenseRepository` 1,299 | P5-S |
| F18 | Cross-tab sync coupled to the audit log | Medium | `activityLogService.logEvent` is the only SSE trigger; mixed awaited and un-awaited calls; repeated missing/duplicate-event findings | P5-B |
| F19 | Analytics computed in the request path | Medium | Anomaly baseline loads every expense once per run (cold 1.25 s after the 2026-12 fix); cache cleared on every write | P5-A |
| F20 | Analytics capped below the data | Low | `analyticsController.js` L151 (months ≤ 60) and L243 (lookback ≤ 365) against 23 years of data | P7-HA |
| F21 | No types | Low | 0 `.ts`; API shapes shared by convention | P6 |
| F22 | Inline styles | Low | 62 `style={{…}}` | P4-B (opportunistic) |

### Already healthy (keep, do not "fix")

Test discipline (348 backend + 278 frontend test files, fast-check on both layers), ESLint 9 + ratchet ledger, schema +
append-only migrations, `fail()` + central `errorHandler`, the `Modal` shell + `useModalBehavior`, `ErrorBoundary`,
`ConfirmDialog`, the raw-fetch guard, the SSE ticket flow, DB pragmas (WAL, `busy_timeout`), graceful shutdown, container
hardening, the security baseline, and the single image. Rejected findings from earlier audits stay rejected (see the
archived specs' "Rejected Findings" sections and the audit skill).

---

## Decisions

| ID | Decision | Outcome | Date |
|---|---|---|---|
| D1 | Validation library | **zod** (CommonJS-friendly, infers types for P6) | Accepted 2026-12-11 |
| D2 | Server-state library | **TanStack Query v5** | Accepted 2026-12-11 |
| D3 | Router | **React Router v7** (library/data mode) | Accepted 2026-12-11 |
| D4 | Scoped CSS | **CSS Modules** (built into Vite; no Tailwind) | Accepted 2026-12-11 |
| D5 | Cents migration | **Deferred** to the P1-M2 go/no-go gate | Accepted 2026-12-11 |
| D6 | Mobile navigation | **Bottom tab bar** (Home, Expenses, Accounts, Bank, More) | Accepted 2026-12-11 |
| D7 | Prettier (open since codebase-audit-2026-12 R19) | Proposed: **format on touch**, `prettier --check` on changed files in CI; no mass reformat of 1,195 files | Decide in A0.4 |
| D8 | Canonical transaction helper | **`db.withTransaction(db, callback)`** serializes transactions and unrelated operations per managed connection, joins nested calls in the same async context, and passes the real handle. It uses `BEGIN IMMEDIATE TRANSACTION`, preserving the existing lock mode; it waits for joined work and statement callbacks, and treats nested failures as rollback-only. The legacy `dbHelper` APIs delegate to it until slice 2 migrates their adopters. | Accepted 2026-12-24 (P1-T slice 1; F4 isolation hardening in #26) |
| D9 | Default API access path | **`apiClient`** for JSON; `authAwareFetch` only for uploads, blobs and the SSE ticket; `fetchWithRetry` folded into query retries (P2) | Accepted with D2 |

---

## Baseline Metrics

Measured by `scripts/report-arch-metrics.js` (A0.1) on 2026-12-11 over non-test source files; CI enforces the limits in
`arch-budget.json` through `scripts/check-arch-budget.js` (`npm run arch:check`). Counts are occurrences, not lines.
Rows marked *manual* aren't automated: their phase checks them in its acceptance criteria.

| Metric (`arch-budget.json` key) | Baseline | Current slice | Target | Phase |
|---|---|---|---|---|
| Controller error-text matches (`backend.controllerMessageMatches`) | 122 | 73 | 0 | P1-E |
| Controller `catch` blocks (`backend.controllerCatchBlocks`) | 170 (148 after sync slice) | 80 | ≤ 5, documented | P1-E |
| Controller `res.status(400)` (`backend.controllerStatus400`) | 314 | 153 | 0 | P1-E/V |
| Raw `BEGIN` outside the helpers and migrations (`backend.rawTransactionStatements`) | 3 (`expensePeopleRepository` ×2, `placeNameRepository`) | 3 | 0 | P1-T |
| SQL `SUM(` not in `ROUND(` (`backend.sqlSumWithoutRound`; `arch:not-money` marks count sums; `arch:preserve-precision` marks legacy sub-cent sums used before balance output rounding) | 72 | 55 | 0 unannotated | P1-M |
| Backend files > 800 lines (`backend.filesOver800Lines`) | 8 | 7 | 0 | P5-S |
| Controllers importing repositories / `db` (`backend.controllersImporting*`) | 5 / 1 | 5 / 0 | 0 / 0 | P5-D |
| `new CustomEvent(` (`frontend.windowCustomEvents`) | 20 | 18 | 0 | P2 |
| `console.*` outside the logger (`frontend.consoleCalls`) | 1 (`utils/errorHandler.js`) | 1 | 0 | P2.4 |
| `window.confirm`/`alert` (`frontend.browserDialogs`) | 11 | 10 | 0 | P3.C |
| Index keys (`frontend.arrayIndexKeys`) | 39 | 33 | 0 | P3.1/P4-B |
| Hand-rolled overlays (`frontend.handRolledOverlays`) | 39 | 38 | 0 | P3.3 |
| Component files > 400 lines (`frontend.componentFilesOver400Lines`) | 25 | 24 | 0 | P3.1 |
| Inline `style={{}}` (`frontend.inlineStyles`) | 62 | 61 | dynamic values only | P4-B |
| Hex colours outside `variables.css` (`css.hexColors`) | 1,741 | 1,589 | 0 | P4-B |
| `!important` (`css.importantDeclarations`) | 72 | 69 | ≤ 5, documented | P4-B |
| `[data-theme='dark']` outside `variables.css` (`css.darkThemeOverrides`) | 66 | 66 | 0 | P4-B |
| Distinct font sizes (`css.distinctFontSizes`) | 93 | 93 | ≤ 8 tokens | P4-A |
| `@media` rules (`css.mediaQueries`) | 268 | 259 | 3 breakpoint tokens + container queries | P4-B |
| CSS lines (`css.lines`, reported only: features add CSS) | 40,610 (281 kB up-front) | — | < 15k (estimate) | P4-B |
| ESLint warnings (CI `--max-warnings`) | 491 (cap lowered from 514 in A0.1) | 455 | per [ledger](#lint-ratchet-ledger) | all |
| `useEffect`-driven fetches in components | *manual* | — | 0 outside query hooks | P2.3 |
| Cross-domain deep imports | *manual* until P5-D adds the boundaries rule | — | 0 | P5-D |
| Mutating routes without a domain event | *manual* until P5-B's route-walk test | — | 0 | P5-B |
| Cold `/api/analytics/anomalies` (prod copy) | 1.25 s | — | < 500 ms | P5-A |

> **Corrections found by A0.1's G1 step** (the review's PowerShell counts were line-based or used loose patterns):
> frontend `console.*` is **1**, not 70 (the logger migration part of R7 is essentially done; P2.4's remaining work is the
> silent `catch` blocks); browser dialogs are **11**, not 13; overlays are **39**, not 25; backend files over 800 lines are
> **8**, not 9; R18's duplicate `findById` methods were already removed (only the lint rule was left at `warn`).

---
## Phases and Sequencing

```mermaid
flowchart LR
  P0[P0 Ratchets, PR template, quick wins] --> P1E[P1-E Errors]
  P0 --> P1T[P1-T Transactions]
  P0 --> P1M[P1-M Money]
  P1E --> P1V[P1-V Validation]
  P0 --> P2[P2 Query cache, SSE invalidation, error states]
  P0 --> P4A[P4-A Tokens + primitives]
  P2 --> P3[P3 Router, pages, IA]
  P4A --> P3
  P3 --> P4B[P4-B CSS per page, rides with P3]
  P1E --> P5[P5 Domains, events, analytics]
  P1V --> P5
  P1T --> P5
  P5 --> P7[P7 Historical analytics features]
  P5 --> P6[P6 Types, optional]
  P1M -. gate .-> P1M2[P1-M2 Cents go/no-go]
```

**Why this order:**

1. **P0 first.** Ratchets and the PR template make the quality gate mechanical; without them, slices regress.
2. **P1 (backend correctness) and P2 (frontend data layer) run in parallel.** They don't touch each other, and both
   lower the bug rate before the large structural moves.
3. **P3 waits for P2 and P4-A.** A mega-modal is split at the moment it becomes a page. With query hooks and primitives
   already available, the pages come out thin. Without them, the same plumbing gets copied and ripped out later.
4. **P4-B rides along with P3.** Each page is restyled as it moves, so no file is touched twice.
5. **P5 comes after P1.** Moving domains is mechanical once every controller uses `asyncHandler` + validation + one
   transaction helper.
6. **P7 comes after P5-A.** Removing the analytics caps without summary tables reintroduces full-history scans.
7. **P6 last and optional.**

**Rough size (solo maintainer, part-time):** P0 ≈ 5 PRs; P1 ≈ 30; P2 ≈ 12; P3 ≈ 15; P4 ≈ 15; P5 ≈ 15; P7 ≈ 14;
P6 open-ended. Releases go out at least at each phase exit.

---

## Phase 0 — Ratchets, Template and Quick Wins

### A0.1 Architecture metrics script and budget

- `scripts/report-arch-metrics.js` prints the [Baseline Metrics](#baseline-metrics) as JSON (non-test files only).
- `arch-budget.json` holds the current maxima (same pattern as `test-budget.json` / `bundle-budget.json`).
  `scripts/check-arch-budget.js` fails CI when a metric goes **up**.
- **AC:** an "Architecture budget" CI job runs on every PR. Raising a value means editing `arch-budget.json` in the
  diff, so it shows up in review. "measure" rows in this spec are filled in.
- **Tests:** counter unit tests in `scripts/__tests__/` (per ci-scripts instructions).

### A0.2 Lint and Stylelint guardrails — re-scoped (folded into each phase)

**Changed 2026-12-11 (during A0.3).** A0.1's budget already ratchets every pattern listed here (error-text matching,
`max-lines`, `confirm`/`alert`, hex colours, `!important`), so adding the same checks as `warn`-level rules would
enforce them twice and add about 2,000 warnings under the `--max-warnings` cap for no extra protection. Instead:

- Each phase adds the lint rule for its pattern **at `error`** in the slice that brings its budget metric to 0 (part of
  the phase exit gate). Editor feedback arrives exactly when the rule can be strict.
- **Stylelint** (`color-no-hex`, `declaration-no-important`, a root `lint:css` script) lands in **P4-A** once the
  semantic tokens exist, scoped to `components/ui/` and to each page as P4-B migrates it.
- The `eslint.config.js` header already points at the [Lint Ratchet Ledger](#lint-ratchet-ledger) (done at consolidation).

### A0.3 PR template with the quality gate — ✅ built

- `.github/pull_request_template.md`: plan slice (or "Not a plan slice"), G1–G7 checklist with one line of evidence each,
  before/after table, verification, review findings, found-not-fixed.
- `docs/development/FEATURE_BRANCH_WORKFLOW.md` → "PR Description" explains it. `promote-feature.ps1` and
  `create-pr-from-main.ps1` pass their own `--body` (the template doesn't apply), so a slice PR opened that way gets its
  description edited with `gh pr edit --body-file`. Changing the scripts to read the template was not worth it: they
  already build bodies with issue links, and the gate evidence has to be written by hand anyway.

### A0.4 Prettier decision (D7)

- Implement the accepted option: a CI step running `prettier --check` on the PR's changed files only, or remove the
  unused Prettier setup.

### A0.5 Quick wins carried from the remediation spec — ✅ done (in the A0.1 PR)

- **R18:** the duplicate `findById` methods in `incomeRepository` and `investmentValueRepository` had already been
  removed (one each, verified 2026-12-11; `no-dupe-class-members` had 0 warnings). `no-dupe-class-members` is now
  `error` (removed from the `PREEXISTING_CORE` warn list in `eslint.config.js`).

---

## Phase 1 — Backend Correctness

### P1-E Errors (continues R9; absorbs R12 and TECH-DEBT "asyncHandler + typed errors")

Builds on `utils/httpError.fail(message, status, extra)` + `middleware/errorHandler.js` + `asyncHandler`. **No new error
classes** (R9 decision, 2026-11-29). R10 (no leaked 5xx text) is already built.

- **Slice 0 (first PR) — ✅ built:** `errorHandler` translates a SQLite constraint violation that no service
  translated: UNIQUE → 409, FOREIGN KEY → 409 on `DELETE` and 400 otherwise, CHECK / NOT NULL → 400, each with a fixed
  client message (the raw one names tables and columns; it is still logged). **G1 correction:** the sqlite3 driver has
  no extended codes such as `SQLITE_CONSTRAINT_UNIQUE`; every kind is `code: 'SQLITE_CONSTRAINT'` with the kind only in
  the message, so the handler reads the message — in this one place. An error that already carries a status (a service
  that translated it, e.g. `peopleService`'s duplicate name) is left alone. `sendServerError` is unchanged (it answers
  500 by design and disappears as each controller migrates). Controller slices delete their own constraint branches
  where the handler's generic message is good enough, and translate with `fail()` in the service where the user needs
  a specific one (e.g. "Billing cycle record already exists for this period").
- **Per controller (one PR each):** services throw `fail(msg, 400|404|409)` for expected failures; handlers become
  `asyncHandler(async …)` with no `try/catch`; dead message-matching branches are removed.
- **Order:** `peopleController`, `billingCycleController`, `settingsController`, `reminderController`,
  `placeNameController`, `syncController`, `investmentController`, `merchantAnalyticsController`,
  `activityLogController`, `investmentValueController`, `incomeController`, `fixedExpenseController`,
  `authController` (with a documented exception), `backupController` and `budgetController` are done. Continue with
  remaining controllers smallest first; `categoryController` has nothing to migrate. `loanBalanceController`'s two raw-message
  400 answers were removed in #55. Its four remaining catches are migrated in the loan-balance slice: all six routes
  use `asyncHandler` once, with central logging/formatting. Four routes retain their historical forced-500 service
  errors via route-local status compatibility middleware; local 400/404 responses stay inline to preserve that
  distinction, while create/update retain the service's existing `fail()` statuses. Changing this policy requires a
  separate behaviour decision. The missing `loanBalanceService.getBalanceForMonth` method is a P1-E follow-up, not
  silently repaired here; a valid monthly GET currently returns a generic 500.
- **R12 inside the expense controller slice:** the `createExpense` catch logs the original error, keeps a 4xx
  `statusCode` and message when present, and wraps with `new Error(msg, { cause })` otherwise.
- **AC per controller:** 0 `catch`, 0 `error.message` matches, identical status codes and bodies (zero assertion changes).
  **End:** add the controller `.message`-matching `no-restricted-syntax` rule at `error`; `backend.instructions.md` "Current state" paragraph updated.

### P1-V Request validation (absorbs TECH-DEBT "validators consistency" and R14)

- `validate({ params, query, body })` middleware on zod (D1). Parsed values replace `req.body`/`req.query`: numbers
  coerced, empty strings → `null`, dates checked against the calendar.
- Shared schemas in `backend/schemas/common.js`: `money` (finite, ≤ 2 decimals via `hasAtMostTwoDecimals`), `isoDate`
  (calendar-valid), `yearMonth`, `id`, `paymentMethodId`, `months(1..60)`.
- **Slices:** one route file per PR, paired with that controller's P1-E slice where possible.
- **R14 in the merchant-analytics slice:** `expenseRepository` L885/L902 bind a JS-computed cutoff instead of
  interpolating `${months}`; the repository rejects non-integer or out-of-range `months`; results are identical for
  1, 2, 12 and 60 (including month-end days); `EXPLAIN QUERY PLAN` uses the `expenses(date)` index. `strftime` in
  `GROUP BY` stays.
- **Loan payment dates (found in #41):** the write validator accepts impossible dates such as `2024-02-30`, and one
  stored malformed date stops the mortgage snapshot rebuild. `isoDate` closes the first; decide the second here.
- **AC:** malformed input → `400 { error, details[] }` before the controller runs, and the duplicate controller checks
  are deleted. Business rules stay in services. **Tests:** a table-driven test per route file; PBT for `money` and
  `isoDate` with invariant comments.

### P1-T One transaction path (absorbs R11 and TECH-DEBT "transactions")

- **Slice 1 (decides D8):** read `db.withTransaction`, `dbHelper.runInTransaction`, `dbHelper.transaction`, and the raw
  `BEGIN` in `expensePeopleRepository` and `placeNameRepository`. Pick one canonical helper that (a) serializes
  transactions on the shared connection, (b) lets a call made inside a running transaction join it instead of nesting,
  and (c) passes a real db handle. Document it in `database.instructions.md`.
- **Slice 2:** migrate the adopters (`expenseService` ×2, `creditCardPaymentService`, Plaid sync/inbox, both
  repositories); delete the other helpers.
- **Slice 3:** `expenseService._createSingleExpense` (insert + balance update + people allocations) runs atomically when
  not given a connection.
- **Follow-up:** make `fixedExpenseRepository.copyFixedExpenses` atomic: a later insert failure currently leaves the
  earlier copied rows in place. Cover rollback on a mid-copy failure in its own slice.
- **Follow-up (found in #41):** `balanceCalculationService.recomputeMortgageSnapshots` reads the loan's history, walks it
  and then writes snapshots without a transaction. With made-up data ($1,000 mortgage, overlapping payments of $100 and
  $50) the stored snapshot can miss one payment: $900 instead of $850 until the next payment. Run the read and the
  writes in one transaction, and test it by holding one rebuild between them.
- **Follow-up (found in the snapshot rebuild slice; fixed in the atomic mortgage changes slice):** the steps around a
  mortgage rebuild weren't atomic. All three cases below were reproduced with made-up data by holding one request:
  - `loanBalanceService` reads the rate history before its write and passes the result to the rebuild
    (`rateChangeOverrides`). A balance edit that overlaps a rate update puts the old rate back: 12% instead of 7%.
  - `loanPaymentService.updatePayment` and `deletePayment` read the payment before writing and choose the rebuild's start
    date from that copy. A delete that overlaps a date change leaves earlier months reduced by a payment that no longer
    exists.
  - `loanBalanceService.updateCurrentRate` writes back the balance and source it read earlier. A rate update that overlaps
    a manual balance entry for the current month replaces the entered balance with the old generated one.

  Each payment, balance and rate change now reads, writes and rebuilds in one transaction. **Decided 2026-12-31 (user):**
  a failed rebuild undoes the payment and shows an error. The accepted cost is that a mortgage whose rebuild keeps
  failing can't take payments until the cause is fixed. Balance and rate changes follow the same rule.
- **AC:** one helper; tests that force a mid-sequence failure leave no partial rows (single expense, people allocation,
  card payment); a concurrency test shows two overlapping transactions serialize. Full backend suite runs.
- **Isolation boundary:** `backend/database/connectionGate.js` coordinates the managed in-process connection.
  The `dbHelper` regression checks that an outside `queryOne` cannot see a pending insert and an outside
  `execute` survives rollback. SQLite locking governs
  independent connections/processes; this slice does not claim broader coordination. `_createSingleExpense`
  atomicity and remaining adopter migrations stay in P1-T slices 2/3.

### P1-M Money: make the float convention safe (no schema change)

- **M1.1:** `roundMoney(sqlExpr)` → `ROUND(expr, 2)` helper; round money aggregates at their output boundary
  (one repository per PR). Balance calculations must preserve legacy fractional-cent values through subtraction and
  round only the resulting balance; annotate their intermediate sums `arch:preserve-precision` with this reason.
- New loan-payment input paths accept at most two decimal places. Existing stored sub-cent payments are not rewritten
  and remain at full precision inside balance calculations.
- **M1.2:** service money math (`+=`, accumulation, subtraction) goes through `toCents`/`round2`.
- **M1.3:** `frontend/src/utils/money.js` mirrors the backend helpers; client-side totals use them.
- **AC:** PBTs cover cent-valued aggregate inputs and balance calculations preserve legacy fractional-cent amounts
  until the final balance boundary; no unrounded `SUM` remains without an explicit `arch:preserve-precision` or
  `arch:not-money` annotation.

### P1-M2 Cents migration go/no-go (D5)

Decide after M1. **Go** only if M1's property tests or a production data check (`SUM(amount)` vs
`SUM(ROUND(amount*100))/100.0` per table) show drift that rounding at the boundary can't fix, or if P6 makes a `Cents`
type cheap. If go: one table per release (expenses first). Add an `_cents INTEGER` column and backfill it (migration +
`schema.js` + test DB), switch reads, then writes, then drop the `REAL` column by table rebuild in a later release.

---

## Phase 2 — Frontend Data Layer

Absorbs R7, and TECH-DEBT "shared `useFetchData`", "error-state UI", "split `SharedDataContext`", "API-calling pattern"
and "console → logger". TanStack Query replaces the planned `useFetchData` hook.

### P2.1 TanStack Query foundation

- `QueryClientProvider` at the root; query functions wrap the existing `services/*Api.js` (raw-fetch guard and
  `authAwareFetch` stay intact); query keys centralized in `frontend/src/queries/keys.js`; test-utils get a
  `QueryClient` wrapper.
- Defaults: `staleTime` 30s, retry 2 for GETs (replaces `fetchWithRetry` for queries), no retry for mutations.
- **AC:** the first resource (`plaid.status`, fetched by 4 hooks) issues one request per invalidation.

### P2.2 SSE → query invalidation

- `useDataSync` maps the SSE `entity_type` (through `ENTITY_TYPE_ALIASES`) to `invalidateQueries`. `useSyncEvent` and the
  window `syncEvent` are deleted once their consumers have migrated.
- **AC:** every "stale until reopened" screen refreshes live (loan, investment and credit-card detail views,
  Income/Fixed Expenses editors, Budgets tabs, Annual Summary, Analytics Hub); one SSE → refetch test per domain.
- **Note (P2.2):** `useSyncEvent` and the window `syncEvent` stay until P2.3 has moved each domain's reads to
  queries. Screens that still load by hand use `useSyncReload` with `useReloadTracker`; the last P2.3 slice deletes
  `useSyncEvent`, the event and `announceSyncChange`'s window dispatch.

### P2.3 Resource migrations (one domain per PR)

Order: payment methods (removes `paymentMethodsRefreshTrigger` and `SharedDataBridge`) → expenses (server half of
`ExpenseContext`) → people / budgets (rest of `SharedDataContext`) → cards → loans/investments → income/fixed →
analytics → system.

- **AC per PR:** no `useEffect` fetches, `isMounted` flags or refresh counters in that domain; mutations use
  `useMutation` + invalidation. **End:** `SharedDataContext` and the server half of `ExpenseContext` are deleted;
  contexts hold UI state only; `CustomEvent` metric 0; `apiClient` is the only JSON path (D9).

### P2.4 Error states and logging (R7)

- `ErrorState` (P4-A primitive; land a minimal version here if P4-A isn't merged yet) renders on any query error with a
  retry; raw exception text never reaches the DOM; mutation errors show an inline transient message.
- **Per-section** error state: one failed section (e.g. a `SummaryPanel` card) doesn't blank its siblings.
- All production `console.*` → `createLogger`. `FilterContext` validation warnings → `logger.warn` (not shown to users).
- **Order** (R7): `SharedDataContext` → `App.jsx` → `SummaryPanel` → analytics views → `TaxDeductible` → rest. Each
  usually rides with that domain's P2.3 PR.
- **AC:** `no-console` → `error` for `frontend/src/**`; a test per file: rejected fetch renders `ErrorState`, retry refetches.

---

## Phase 3 — Router, Pages and Information Architecture

### P3.0 Router foundation and shell

- React Router v7 (D3). The Express SPA fallback already exists (`backend/server.js` L285).
- Shell: header + left nav (bottom tab bar on mobile, D6) + `<Outlet>`; lazy pages.
- `?year=&month=` in the URL replaces `FilterContext`'s selected month. The search filters become URL params,
  which removes the `SearchBar` prop drilling (TECH-DEBT).
- Fix the mobile overflow (TECH-DEBT UI #18: `MonthSelector` < 360px, expense table on portrait tablets) in the new shell.
- **AC:** `/` behaves exactly as today; Back and refresh keep the page and month.

### P3.1 Pages (one per PR, in this order)

Each page slice does three things in the same PR: the modal becomes a page split into **≤ 400-line** sections that own
their queries and `ErrorState`; its `ModalContext` flag and opener are deleted (callers navigate instead); and it is
styled with P4-A primitives (that page's P4-B).

| # | Route | Replaces | Also closes |
|---|---|---|---|
| 1 | `/settings/:section?` | `SettingsModal`, `SystemModal`, `PeopleManagementModal` | R17c done by deletion (`BackupSettings` was never rendered); R15 key (`SystemModal` backups list); icon-button names in People (TECH-DEBT UI #7) |
| 2 | `/reports/annual` · `/reports/tax` · `/reports/analytics` | `AnnualSummary`, `TaxDeductible`, `AnalyticsHubModal` | R17e; TECH-DEBT UI #6 (pre-bucket `TaxDeductible` by month in `useMemo`); tab roles (UI #10); `AnnualSummary` keys |
| 3 | `/accounts` · `/accounts/cards/:id` · `/accounts/loans/:id` · `/accounts/investments/:id` | `FinancialOverviewModal`, `CreditCardDetailView`, `LoanDetailView`, `InvestmentDetailView` | R17a (4 sections), R17d; R15 keys (`LoanDetailView` L1098, `InvestmentDetailView` L619, `MortgageTabbedContent`, `MigrationUtility`); tab roles on cards (UI #10); **EFUX Req 3**: statement entry inline in the cycle list (removes the L2/L3 modal layers) |
| 4 | `/budgets/:tab?` | `BudgetsModal` | R15 key (L583); colour-only status gets text + icon (UI #12); `progress` rounds down for threshold labels |
| 5 | `/bank` · `/bank/inbox` · `/bank/connections` | `BankImportModal` | the Plaid-script-on-render wrapper stays intact (audit skill) |
| 6 | `/income` · `/fixed-expenses` | `IncomeManagementModal`, `FixedExpensesModal` | `FixedExpensesModal` 28 `useState` |
| 7 | `/expenses` | current main screen | `ExpenseList` decomposition (`ExpenseRow` memo, filters, pagination; TECH-DEBT); R16 (**measure first**: close as "not needed" if pagination caps rows; otherwise virtualize above 200 rows, then `ActivityLogTable`, `LoanPaymentHistory`); R15 key (L222); `ExpenseForm` stays a **dialog** and is split: **EFUX Req 7** (`MedicalExpenseFields`, `InvoiceSection`, `AdvancedOptions`; R17f), **EFUX Req 2** (chip/checkbox people picker replaces the multi-select and `PersonAllocationModal`, its own PR), R15 keys (L944, L1421), `MoneyInput`/`DateInput` adoption |
| 8 | `/` Home | (new) | net worth, cash flow this month, budget status, Needs Attention (P3.2) |

- **AC per page:** deep link works; Back returns to where the user was; no file > 400 lines in the moved area; tests are
  rewritten only where they opened the modal. **End:** `ModalContext` holds true dialogs only (expense form, confirm,
  PDF viewer, version upgrade), which also ends its re-render fan-out (TECH-DEBT UI #11).

### P3.2 Needs Attention inbox (replaces 8 banner types)

- A single `GET /api/reminders` feed aggregated in `reminderService` (route + controller + `API_ENDPOINTS` + API doc row).
  `NeedsAttention` renders on Home plus a header bell with a count. One shared row component with a primary action and
  dismiss/snooze, and keyboard handling written once.
- **AC:** every current reminder type appears; dismiss and snooze persist; keyboard test for the row once; the 8 banner
  components are deleted; reminder docs and user guide updated.

### P3.3 Remaining dialogs on the `Modal` shell (R5 re-scoped; EFUX Req 9)

- Only dialogs that remain dialogs after P3.1 migrate to `Modal`/`useModalBehavior`, which must satisfy the
  UxConsistency PBT guardrails (overlay, width, z-index). R5's 7 batches are replaced by this list.
- **AC:** 0 hand-rolled overlays; `jsx-a11y` rules flipped to `error` (ledger).

### P3.C Confirm and undo

- `useConfirm()` (promise API over `ConfirmDialog`). Deletes of expenses, payments and budget rows get an **undo toast**
  (held client-side 5–8s, then the API call). Create/update success uses the same `Toast` (TECH-DEBT UI #14).
- **AC:** 0 `window.confirm`/`alert`; `no-restricted-properties` for `window.confirm`/`window.alert` added at `error`.

---

## Phase 4 — Design System

### P4-A Tokens and primitives (before P3.1 slice 1)

1. **Semantic tokens** in `variables.css`: `--surface-{1,2,3}`, `--text-{primary,muted,inverse}`,
   `--border-{subtle,strong}`, `--accent`, `--positive`, `--negative`, `--warning`; scales `--font-{xs…2xl}` (≤ 8),
   `--radius-{sm,md,lg,full}`, `--space-*`, `--z-{dropdown,sticky,modal,toast}`; breakpoints 480/768/1024 documented
   (TECH-DEBT UI #17). Each token has one light and one dark value in `variables.css` only; `color-scheme` stays declared
   in CSS.
2. **Primitives** in `frontend/src/components/ui/` with CSS Modules:
   - `Button`, `IconButton` (requires `aria-label`, closes UI #7), `Card`, `Section`, `Stat`, `Badge`
   - `Table` (sticky header, numeric alignment, empty/loading/error states)
   - `Field` (label + hint + error, with `aria-invalid`/`aria-describedby` and a polite live region; closes UI #8)
   - `MoneyInput` and `DateInput` (**EFUX Req 8**: replace the 3 amount inputs and the duplicated date + error blocks)
   - `Money` and `DateText` (one formatter path, `en-CA`; closes UI #15)
   - `Tabs` (`tablist`/`tab`/`aria-selected`/`aria-controls`; closes UI #10)
   - `Dialog` (over `Modal`), `Toast`, `EmptyState`, `ErrorState`, `LoadingState`/`Skeleton` (closes UI #13)
3. **Content guide** in `docs/development/`: button verbs and labels (TECH-DEBT UI #16), money/date display rules.
4. **AC:** a dev-only `/dev/ui` route renders every primitive in both themes; Stylelint clean in `components/ui/`;
   behaviour tests (focus, keyboard, disabled, aria wiring), not styling tests.

### P4-B Page-by-page CSS migration (rides with each P3.1 slice)

- The page's CSS becomes `*.module.css`: hex → semantic tokens, ad-hoc buttons/cards → primitives, `[data-theme='dark']`
  blocks deleted, **dead selectors deleted** (closes the codebase-audit-2026-12 dead-CSS item; confirmed with grep and
  the build, not blind). Components that render at varying widths use container queries; page layout uses only the
  three breakpoints. Inline `style={{}}` removed where a primitive or class covers it.
- **AC per page:** Stylelint clean for that page; dark audit finds 0 elements; production build checked; metrics lowered.
  **End:** Stylelint rules to `error`; `App.css` keeps only shell layout.

---

## Phase 5 — Backend Domains, Events and Analytics

### P5-D Domain modules (absorbs TECH-DEBT "BaseRepository" and codebase-audit-2026-12 R14)

```
backend/domains/
  expenses/  budgets/  cards/  loans/  bank/  income/  analytics/  system/
    each: routes, controller, services, repositories, schemas, index.js (public API)
backend/shared/  db, logger, money, dates, httpError, asyncHandler, validate, repo (run/get/all helper)
```

- **Slice 0:** `shared/repo` helper (`run/get/all` returning Promises) — adopted per domain as it moves (not a
  `BaseRepository` class; SQL stays explicit).
- **Per domain (one PR):** `git mv` files, adopt the repo helper, keep re-export shims at old paths for one release, then
  delete them. Order: system → income → budgets → expenses → loans → cards → analytics → bank.
- **Rule:** cross-domain imports only through `index.js` (`no-restricted-imports`/`eslint-plugin-boundaries`, ratcheted).
- **AC:** 0 controller → repository imports; 0 cross-domain deep imports; one router per domain in `server.js`.

### P5-S Split oversized files (absorbs R17b and TECH-DEBT "split `createExpense`")

- `anomalyDetectionService` → `analytics/anomaly/{baseline,strategies,grouping,formatting}.js` along its private-method groups.
- `billingCycleController` → thin; logic into `cards/` services.
- `expenseService.createExpense` → orchestration over pure helpers (validation, future months, balances), then side
  effects; `expenseRepository`, `backupService`, `invoiceService` split by concern.
- **AC:** no backend file > 800 lines; public surfaces unchanged; zero assertion changes.

### P5-B Domain events (absorbs R13 and TECH-DEBT "activity-log hardening")

- `shared/domainEvents` (`emit(type, payload)`, subscribers). The activity log, SSE broadcast and notifications become
  subscribers; services `emit` instead of calling `logEvent`. Subscribers never throw to the emitter and log their own
  failures, so the awaited/un-awaited question goes away.
- **Safety net:** an integration test walks every POST/PUT/PATCH/DELETE route in `server.js` and asserts at least one
  event; a second test asserts no route emits the same event type twice (the old controller + service duplication).
- **AC:** `logEvent` is called only by its subscriber; mutating-routes-without-event metric 0; `unhandledRejection` hook
  records nothing in a full backend run.

### P5-A Analytics off the request path (absorbs R8 residual and HA Part C)

- `monthly_category_totals` (year, month, category, method, total, count) maintained by a domain-event subscriber,
  plus a rebuild script/migration. Anomaly baselines, trends, predictions and seasonal read it.
- Cache completed years indefinitely, the current year with a 1h TTL, invalidated by events (HA C2).
- **AC:** characterization tests **before** the switch; cold `/api/analytics/anomalies` < 500 ms and every full-history
  endpoint < 500 ms on a production copy (HA C1); no `findAll()` in `analytics/`.

---

## Phase 6 — Types (optional)

1. `// @ts-check` + JSDoc on `shared/` and `frontend/src/utils/`; `tsc --noEmit` job over those files.
2. DTO types inferred from the zod schemas (D1), shared with the frontend query functions.
3. `.js` → `.ts` per domain only after P5. Not required for this spec to be complete.

---

## Phase 7 — Historical Analytics (feature track; from historical-analytics-enhancements)

Behaviour changes, built on P5-A. One requirement per PR; the full quality gate applies. Detailed requirement text and
design (AD-1…AD-5) are in the [archived spec](../archive/historical-analytics-enhancements/spec.md); the summaries below
are the plan of record.

| ID | Requirement | Key acceptance |
|---|---|---|
| HA-A1 | Remove the 60-month seasonal cap | `?months=all` accepted (`analyticsController.js` L151); default unchanged |
| HA-A2 | Remove the 365-day anomaly lookback cap | Raised cap (L243); default unchanged; latency < 500 ms |
| HA-A3 | Weighted historical average in predictions | Exponential decay (24-month half-life) over SQL monthly totals |
| HA-A4 | Configurable trends window | Optional `?historyMonths=N`; default 6 |
| HA-B1 | Annual summary (multi-year) | **Check against the existing `/api/expenses/annual-summary` first**; extend, don't duplicate |
| HA-B2 | Category evolution (decade heatmap) | year × category totals from summary table |
| HA-B3 | Merchant loyalty timeline | first/last seen; active < 90 d, inactive 90–365 d, churned > 365 d |
| HA-B4 | Spending velocity and acceleration | first/second differences of monthly totals |
| HA-B5 | "This month in history" | same month across all years |
| HA-B6 | Lifestyle phase detection | changepoint analysis over monthly totals |
| HA-B7 | Long-term seasonal model | multi-year seasonal indices |
| HA-B8 | Annual net position trend | income − (variable + fixed) per year |
| HA-B9 | Lifetime spend per payment method | totals and first/last use per method |

Frontend views live under `/reports/history` (P3.1 slice 2 creates `/reports`). Each new endpoint needs a route,
controller, service, `API_ENDPOINTS` entry and an API doc row.

---

## Traceability Matrix

Every open item from the superseded sources, and where it now lives. "Done" items are listed only where a reader might
otherwise look for them.

### codebase-quality-remediation (archived)

| Item | State at consolidation | Destination |
|---|---|---|
| R1–R4, R6, R19–R31 | Done | — |
| R5 Migrate modals to shell | Not started | **P3.3** (re-scoped: dialogs only) |
| R7 Logging + error states | Not started | **P2.4** |
| R8 Bound analytics queries | Done by codebase-audit-2026-12 PR 6 (prediction bounded; anomaly once per run, 1.25 s) | Residual → **P5-A** |
| R9 `asyncHandler` | 1 of 24 | **P1-E** |
| R10 Stop leaking `error.message` | Built 2026-11-29 | — |
| R11 Consolidate transactions | Not started | **P1-T** |
| R12 `createExpense` error masking | Not started | **P1-E** (expense controller slice) |
| R13 Activity-log fire-and-forget | Not started (`logEvent` never throws, per audit 2026-12 R4) | **P5-B** |
| R14 Parameterize `${months}` | Not started | **P1-V** (merchant-analytics slice) |
| R15 Index keys | Not started | **P3.1** slices 1, 2, 3, 4, 7 (sites listed there) |
| R16 Virtualize long lists | Not started | **P3.1** slice 7 (measure first) |
| R17 Mega-components | Not started | **P3.1** (17a, c, d, e, f), **P5-S** (17b) |
| R18 Duplicate `findById` | Not started | **A0.5** |
| Lint ratchet ledger | Active | [Lint Ratchet Ledger](#lint-ratchet-ledger) |

### expense-form-ux-improvements (archived)

| Item | State | Destination |
|---|---|---|
| Req 1, 4, 5, 6 | Done | — |
| Req 2 Chip people picker | Not started | **P3.1** slice 7 (own PR) |
| Req 3 Inline statement entry | Not started | **P3.1** slice 3 |
| Req 7 Split `ExpenseForm` | Not started | **P3.1** slice 7 |
| Req 8 `MoneyInput` / `DateInput` | Not started | **P4-A** |
| Req 9 Shared `Modal` | Shell built (R4); adoption pending | **P3.3** |

### historical-analytics-enhancements (archived)

| Item | State | Destination |
|---|---|---|
| A1–A4 | Not started (caps verified present) | **P7** HA-A1…A4 |
| B1–B9 | Not started | **P7** HA-B1…B9 |
| C1 Query performance | Not started | **P5-A** |
| C2 Caching | Not started | **P5-A** |

### codebase-audit-2026-12 (archived, closed) — items it left open

| Item | Destination |
|---|---|
| R15 dead-CSS cleanup | **P4-B** |
| R19 Prettier `format:check` | **A0.4** (D7) |
| R14 repository helper | **P5-D** slice 0 |
| R18 mega-components | **P3.1** / **P5-S** |
| R20 SHA-pin `dorny/paths-filter`; R13 restore sync fs calls; Dependency Review first real run | TECH-DEBT |

### docs/TECH-DEBT.md

| Item | Destination |
|---|---|
| Backend: `asyncHandler` + typed errors | P1-E |
| Backend: transactions + serialization (2026-11-07 note) | P1-T |
| Backend: `BaseRepository` | P5-D (repo helper) |
| Backend: split `createExpense` | P5-S |
| Backend: parallelize serial awaits | Done for `_validatePeopleExist`; the rest via gate G3/G4 |
| Backend: validators consistency | P1-V |
| Backend: activity-log hardening | P5-B |
| Backend: magic numbers; log redaction | **Stays in TECH-DEBT** |
| Frontend: mega-components (`ExpenseForm`, `FinancialOverviewModal`, `ExpenseList`) | P3.1 slices 3, 7 |
| Frontend: shared `useFetchData` | P2 (TanStack Query replaces it) |
| Frontend: error-state UI | P2.4 |
| Frontend: split/selectorize `SharedDataContext` | P2.3 (deleted) |
| Frontend: API-calling standardization | P2 + D9 |
| Frontend: `SearchBar` prop drilling | P3.0 (URL filters) |
| Frontend: memoize per-render work | Gate G3/G4, measured |
| Frontend: `console.*` → logger | P2.4 |
| Frontend: list virtualization | P3.1 slice 7 (R16) |
| UI #6 `TaxDeductible` render cost | P3.1 slice 2 |
| UI #7 icon-button names | P4-A `IconButton` + G3 |
| UI #8 form error wiring | P4-A `Field` |
| UI #9 modal semantics | P3.3 |
| UI #10 tab roles | P4-A `Tabs` |
| UI #11 `ModalContext` fan-out | P3.1 end state |
| UI #12 colour-only budget status | P3.1 slice 4 |
| UI #13 loading UI | P4-A `LoadingState`/`Skeleton` |
| UI #14 success feedback | P3.C `Toast` |
| UI #15 duplicate formatters | P4-A `Money`/`DateText` |
| UI #16 labels/terminology | P4-A content guide |
| UI #17 units/breakpoints | P4-A tokens |
| UI #18 mobile overflow | P3.0 |
| UI #19 login logo dimensions | **Stays in TECH-DEBT** |
| CI: `node_modules` caching, timing delta, SHA pin, PBT caching, SARIF | **Stays in TECH-DEBT** |
| Backup controller restore test timeout | **Stays in TECH-DEBT** |
| Doc/config drift (versioning, port defaults) | **Stays in TECH-DEBT** |

---

## Lint Ratchet Ledger

Rules held at `warn` until the item that clears them, which flips them to `error`. Counts re-measured 2026-12-31
(`npx eslint . -f json`, grouped by rule); CI caps the total with `--max-warnings` (455), lowered whenever warnings are fixed.

| Rule | Warnings | Clears with |
|---|---|---|
| ~~`no-dupe-class-members`~~ | ~~2~~ → **0, now `error`** | ✅ A0.5 |
| `no-console` (frontend) | 1 (`utils/errorHandler.js`) | P2.4 |
| `react/no-array-index-key` | 34 | P3.1 slices (R15 sites) + P4-B |
| `jsx-a11y/*` (7 rules) | 200 | P3.3 + P4-A |
| `react-hooks/*` (6 rules) | 114 | P2.3 + P3.1 |
| Controller `.message` matching (rule at `error` when the metric hits 0) | 122 (arch budget) | P1-E |
| `max-lines` (rule at `error` per area when it reaches 0) | 25 components > 400, 8 backend > 800 (arch budget) | P3.1 + P5-S |
| `confirm`/`alert` (rule at `error` in P3.C) | 11 (arch budget) | P3.C |
| Stylelint `color-no-hex`, `declaration-no-important` (added in P4-A) | 1,741 / 72 (arch budget) | P4-B |
| `no-unused-vars` 76, `react/no-unescaped-entities` 14, `no-control-regex` 8, `no-case-declarations` 4, `no-useless-escape` 3, `no-async-promise-executor` 1, unused disable directive 1 | 107 | Opportunistic, in any slice touching the file (G4) |

---

## Risks

| Risk | Mitigation |
|---|---|
| Long migrations stall halfway with two patterns live | Ratchets; each phase ends with the old path deleted and rules at `error` (phase exit gate) |
| The gate slows delivery so much that slices stop | Slices stay small; G1 baselines are copied from the metrics script; G5 uses the review agents; the gate is never waived, but a slice can be split |
| Router migration breaks muscle memory | P3.0 keeps `/` identical; Home lands last; changelog + user guide per slice |
| Query cache shows stale data in new ways | `staleTime` 30s; SSE invalidation is the main freshness path; P2.2 tests |
| Transaction serialization adds latency under load | P1-T concurrency test and production-copy comparison: no meaningful sequential regression; concurrent p95 improved. Re-measure if workload or transaction shape changes |
| Domain move creates huge diffs | `git mv` + shims; no logic in move PRs |
| CSS regressions that screenshots miss | Production build + computed-style dark audit + real-width checks per page |
| Analytics caps removed before summary tables exist | P7 depends on P5-A (enforced by sequencing) |

---

## Progress Tracking

| ID | Item | Status | PR | Notes |
|---|---|---|---|---|
| A0.1 | Arch metrics script + budget | ✅ Done | #626 | 21 metrics (20 budgeted), CI step in the ESLint job, lint cap 514 → 491 |
| A0.2 | Lint/Stylelint guardrails | ➖ Re-scoped | | Duplicated A0.1; each phase adds its rule at `error` when its metric hits 0; Stylelint moves to P4-A |
| A0.3 | PR template with quality gate | ✅ Done | #627 | |
| A0.4 | Prettier (D7) | ☐ | | |
| A0.5 | R18 duplicate `findById` | ✅ Done | | Code was already fixed; rule flipped to `error` in the A0.1 PR |
| P1-E | Errors (R9 + R12) | ◐ | #35, #36, #47, #49, #50, #53, #59, #66 | People, billing-cycle, settings, reminder, place-name, sync, investment, merchant-analytics, activity-log, investment-value, income and fixed-expense (#36) controller migrations are done. The auth slice merged in #47 with a route-local compatibility exception described in the Slice Log; it is not the literal zero-catch/central-error-handler end state. For #35 only, the user accepted retrospective synthetic write counts and an automated two-browser check in place of the G1 and G3 ordering/manual requirements. The user-approved one-work exception covers unavailable reviewer model-family identities; independent review remains required. For #36 only, the user accepted that the independent reviewer's model family could not be verified. The backup slice merged in #49 (7b147977). The credit card statement slice merged in #50 (ac622fe2). The credit card payment slice merged in #53 (e9e2aa0f). Loan-balance slice ready for review in #59, with forced-500 compatibility documented below. Budget slice ready for review in #66, keeping its `{ error: { code, message } }` bodies through one controller-local wrapper. Continue with remaining controllers smallest first. P1-V waits until all P1-E slices are complete. |
| P1-V | Validation (+ R14) | ☐ | | |
| P1-T | One transaction path (R11, D8) | ◐ | #26, #37, #39, #51, #55 | Slice 1 establishes `db.withTransaction` and the managed-connection operation gate; #26's F4 hardening queues unrelated connection work, migrates raw request transactions, and tests independent-context commit/rollback plus auth writes. Expense creation with people and future months merged in #37. Atomic fixed-expense carry-forward merged in #39. Atomic mortgage snapshot rebuilds merged in #51. Making each mortgage payment, balance and rate change atomic with its rebuild merged in #55 (b071d2f5). Other adopters and standalone `_createSingleExpense` atomicity remain. |
| P1-M | Rounded aggregates + money math | ◐ | #23, #32, #38, #40, #41, #659 | M1.1 is partial: `incomeRepository`, `creditCardPaymentRepository`, `allocationRepository`, `fixedExpenseRepository`, `loanPaymentRepository`, `paymentMethodRepository` and `loanRepository` are done. **Loan balances follow a different rule from the other aggregates (user decision, #41):** they keep exact decimals through every total, subtraction and interest step and round once, at the final displayed/API balance. Stored sub-cent payments are never rewritten; new loan payments are limited to two decimals. SQL sums that must stay exact carry an annotation, so the metric counts only unintended ones. Unrounded SUMs 72 → 55. Other repositories and services remain; M1.2, M1.3 and the P1-M2 decision are pending. |
| P1-M2 | Cents go/no-go | ☐ | | |
| P2.1 | TanStack Query + `plaid.status` | ✅ Done | #48 | Merged (3677cee3). Foundation and the first resource: one status request per page load and per change event. |
| P2.2 | SSE → invalidation | ✅ Done | #52 | Merged (bb75f082). Sync events invalidate queries, and every screen in the AC refreshes while open. `useSyncEvent` and the window `syncEvent` stay until P2.3 migrates their consumers. Release 2.0.3 (#56, 7389a41d) shipped without this slice. |
| P2.3 | Resource migrations (8) | ◐ | #61 | Payment methods done (1 of 8); next: expenses |
| P2.4 | Error states + logger (R7) | ☐ | | |
| P3.0 | Router + shell + URL filters | ☐ | | |
| P3.1 | Pages (8) | ☐ | | |
| P3.2 | Needs Attention inbox | ☐ | | |
| P3.3 | Remaining dialogs on shell (R5) | ☐ | | |
| P3.C | Confirm/undo/toast | ☐ | | |
| P4-A | Tokens + primitives (+ EFUX Req 8) | ☐ | | |
| P4-B | Per-page CSS migration | ☐ | | Tracks P3.1 |
| P5-D | Domain modules (8) + repo helper | ☐ | | |
| P5-S | Split oversized files | ☐ | | |
| P5-B | Domain events (R13) | ☐ | | |
| P5-A | Analytics summary tables (HA-C) | ☐ | | |
| P6 | Types | ☐ | | Optional |
| P7 | Historical analytics (13 reqs) | ☐ | | After P5-A |
| REL | Releases and release notes (requested 2026-12-12) | ✅ | #636, #637, #638 | One source (`changelog.json`, #636); **REL-A** change files (`.changes/`) → bump, `CHANGELOG.md` (Keep a Changelog), in-app notes and GitHub Release body; Change File CI check; **REL-B** Updates tab grouped by section, upgrade modal shows every release since the last one seen |

## Slice Log

One entry per merged slice (G7). Newest first.

**P1-T atomic mortgage changes (#55, merged 2026-12-31 as b071d2f5).** Characterization was committed before the implementation.
Creating, updating and deleting a loan payment, saving, editing and deleting a balance, updating a rate and logging an
automatic payment each read, write and rebuild in one transaction. With made-up data, the three overlaps in the P1-T
follow-up now store the same result as running the requests one after the other. **Behaviour change (user decision):** a
failed rebuild undoes the change and answers 500 with a fixed message; it was logged and the change kept. Events and
broadcasts are sent after the commit, so a change that was undone isn't announced; their number and content are otherwise
unchanged. Confirming a fixed expense from the bank (Plaid) is one transaction
too: its checks, the confirmation, the updated amount and the loan payment are saved together or not at all. It used
compensating undo steps, which could leave the fixed expense at the new amount after the payment was refused.
The check for an existing payment moved into the automatic-payment transaction, so two overlapping requests log one
payment, not two. The auto-log prompt and the rate editor show why a change was refused; the prompt hid it, and with
several suggestions it could skip one or crash. `POST` and `PUT
/api/loan-balances` no longer turn every error into a 400 with its raw text: unexpected errors are a generic 500, and
moving a balance to a month that already has one is a 409. Exact decimals and the single final rounding from #41 are
unchanged. Every added overlap and undo test fails on the old code. Synthetic data only (10-year mortgage, 119 payments,
30 samples, two alternating runs), median before → after: recent payment 26.8/26.6 → 21.6/17.6 ms (11 statements both),
edit of the oldest payment 90.8/91.2 → 70.9/55.6 ms (129 both), delete 85.5/71.9 → 72.2/53.5 ms (130 both), payment with
a balance override 74.0/60.8 → 48.0/37.8 ms (29 → 27), rate update 35.0/31.0 → 27.5/22.4 ms (15 both). The runs were
noisy, so read this as "no slower", not as a gain, and not as production latency. Controller catches 94 → 92,
`status(400)` 179 → 177; lint warnings stay at the CI limit of 459. Implementation model: Claude Opus 5.6; reviewer
model: GPT-6.3 Astra. The review found two High, four Medium and one Low issue (a focus test that could pass without the
fix) over four rounds, all fixed. The security review found no vulnerabilities and one Low (a fixed expense kept the bank amount after its payment was
refused), fixed at the user's request. The browser check (both themes, 375/800/1280 px, keyboard) found that the prompt
lost focus after an error, outgrew a phone screen and had low error contrast in the dark theme; all fixed. The affected
suites ran locally and the full suites in CI, as the user asked.
**Found, not fixed (TECH-DEBT):** `loanBalanceRepository.upsert` returns a stale `id` when the month already exists,
`loanBalanceController.deleteBalance` never recalculates later estimated months, `preserveAmount` in
`loanPaymentRepository.update` now only decides the shape of the result, confirming income from the bank still undoes by
hand and shows raw error text, the rate editor loses focus after an error, and a skipped auto-log suggestion comes back
on the next live refresh.

**P1-T atomic mortgage snapshot rebuilds (#51, merged 2026-12-31 as b8160223).** Characterization was committed before the
implementation. `recomputeMortgageSnapshots` now loads the loan, reads its history and writes the snapshots inside
`withSharedDatabaseTransaction`. With made-up data, two overlapping payments ($100 and $50 on a $1,000 mortgage) store
$850; the old code stored $900. A rebuild that fails partway leaves every earlier snapshot unchanged, and the payment is
still kept. Exact decimals and the single final rounding from #41 are unchanged. The added tests fail on the old code; one
checks the transaction itself, so it doesn't depend on timing. Synthetic data only (121-month mortgage, 15 samples, two
runs each), median before → after: rebuild with 121 changed months 668/671 → 77.7/72.9 ms (127 → 130 statements), payment
in the current month 21.7/23.9 → 22.8/23.2 ms (7 → 10), rebuild with no change 639/646 → 66.9/65.4 ms (125 → 127). The
added statements are `BEGIN`, `COMMIT` and, where the caller passes a loan object, one loan read. These numbers don't
establish production latency. Payment create, update and delete each still write 8 rows, one activity event and one
`loan_payment` broadcast. Architecture metrics and the 460 lint warnings are unchanged. `security-review` was not run: no
auth, upload, file, SQL, Plaid or backup code changed. Implementation model: Claude Opus 5.6; reviewer model: GPT-6.3
Astra. No round found a fault in the transaction. Three Medium findings are fixed: the overlap test relied on a delay, two
property suites let the rebuild fail silently because their database has no `loan_balances` table, and the API document
said any later rebuild repairs a failed one. Two High and one Medium finding are older races in the callers, reproduced and
**not fixed here** (G2: a PR is not widened); they are the new P1-T follow-up. The user accepted
deferring them (2026-12-31). The backend unit suite passed (247 suites, 3,887 tests).

**Merged: P2.1 TanStack Query foundation (#48, 3677cee3; 2026-12-26).** Characterization of the status hooks was committed before
the implementation. TanStack Query v5 now sits inside `AuthGate`, so the cache lasts only as long as the signed-in
session. Keys are in `queries/keys.js`; test utilities have a `QueryClient` wrapper. Reads are fresh for 30 s and retry
twice on transient failures only; `apiGet` does not retry, so retries don't stack. Mutations don't retry. `plaid.status`
is the first resource: one subscriber turns `plaid` sync events and Plaid settings changes into one request, and
components ask for a refresh instead of writing the cache. The three bank-data hooks load only after the status is
confirmed and reload when it changes. Behaviour changes: a failed background refresh keeps the last status, so Bank
Import stays open, while bank badges and draw links are hidden until a check succeeds; bank data also reloads after any
successful status refresh. A test harness with all status hooks mounted measured requests on mount and per `plaid` event
going from 8 to 4 (status 5 → 1), and React commits from 2 → 3 on mount and 1 → 2 per event: the extra commit holds bank
requests back while the status is being checked. Bundle: entry JS 284.3 → 318.0 kB (budget 340), initial JS 513.2 →
546.9 kB (600), initial CSS unchanged at 283.6 kB. Architecture metrics and the 464 lint warnings are unchanged. The
frontend suite passed (283 files, 3,132 tests, 7 skipped). On a production build against an empty database, a browser
showed one status request on load and one more for two `plaid` events in the same task. No CSS or markup changed, and no
production data was used. Security review found no vulnerabilities. Implementation model: Claude Sonnet 5.6; reviewer
model: GPT-6.3 Astra. Six review rounds on the then-current diff found ten Medium issues, all fixed with tests: cache
writes racing fetches; dependents loading against an old `enabled: true` after Plaid was turned off (three paths); a
superseded refresh releasing dependents early; a failed refresh closing Bank Import, then leaving old balance checks on
screen; a manual draw reload skipping the status check, then holding an old closure; and a retry test that only
exercised its predicate. The last round found nothing significant.

**In review: P1-T fixed-expense carry-forward (2026-12-25).** Before implementation, a real-SQLite
characterization was committed: copying two synthetic rows wrote two destination rows and emitted one activity event
and one SSE broadcast; a forced second-insert failure left one destination row and emitted neither. The repository
now uses `withSharedDatabaseTransaction`, which registers nested work synchronously and delegates to `withTransaction`,
for its source read and inserts. The failure regression preserves existing destination and source rows and emits no
event or broadcast; a nested copy rolls back with its outer transaction. A detached nested failure and a copy called
inside a different-connection transaction both failed regression tests before the follow-up fix; they now roll back
and reject the mismatched connection, respectively. CI backend unit
shard 1 failed one existing activity-log test because its auto-mocked `withTransaction` returned undefined; wiring
that test to the real helper fixed it. After the nested-transaction fix, four focused suites passed 33 tests; architecture metrics and touched-file
lint warnings did not change. An isolated synthetic comparison
ran while the full suite was active: five alternating rounds of 40 measured two-row copies per variant, after 10
warmups each, yielded median-of-round p50/p95 before → after of 14.816/19.885 → 8.346/12.491 ms; this comparison
preceded the nested-transaction follow-up. The transaction
adds BEGIN/COMMIT control statements; data queries are unchanged. Independent final-diff reviews by Claude Sonnet 5.6
and GPT-6.2 Sol found no remaining significant issues; the implementation model family is unknown, so a
reviewer/implementation family distinction is unverified. The user confirmed that, using an
isolated synthetic two-tab preview, the second page updated without reload. The preview and its data were removed.
An earlier full backend run was stopped after the test files changed during execution: two tests each in
`activityLogService.cleanup.pbt.test.js` and `predictionService.core.pbt.test.js` exceeded 30-second timeouts.
It cannot establish final-revision results. A second full run on `549e52e2` was stopped after concurrent reviewer
test setup attempts could have disturbed its shared test directory; it cannot establish a clean result. The subsequent
serial full run used `CI=true FAST_CHECK_NUM_RUNS=15` on the same code and tests as `c546f433`. It was stopped after
the preserved output recorded failures in eight suites: expense-controller, version-check, loan-payment,
people and settings PBTs; backup-restore, connection-pragmas and activity-log-cleanup integrations. Several tests
timed out; the version-check failures also included a mock-restore error. All eight suites passed separately and
sequentially with the same CI settings (60/60 tests); the cause of the full-run failures remains unverified. No
complete local full-suite pass is claimed. On `c546f433`, both backend unit shards, all three PBT shards, CodeQL,
lint, security audit, Docker smoke and change-file checks passed. CI's actual result artifacts contain all 377 files
discovered by full backend Jest, including integration and backup tests (4,728 passed, none pending); CI partitions
them across Linux jobs rather than running the same single-process sequence. For #39 only, the user explicitly
accepted this complete partitioned CI suite for verification, with the stopped local full-run failures and their
unknown cause disclosed above. Other transaction adopters and
standalone `_createSingleExpense` remain in P1-T.

**In review: P1-T expense creation with people (2026-12-25).** A previous uncommitted draft preceded
characterization; the user authorized a retrospective synthetic baseline for this work only. On the original
code, synthetic single-month and two-future-month creation wrote respectively 1/3 expenses and allocations,
1/3 activity events and SSE broadcasts, and left the stored card balance unchanged. Characterization was
committed before this implementation. The creation path now shares one transaction for expenses, allocations
and response lookup, and emits events after commit; the existing nested adapter joins that transaction.
Synthetic allocation failures in the source and a future month, future insert failure, lookup failure, and
overlapping success/rollback are covered. The focused suites passed 89 tests. Independent reviews by Claude Sonnet
5.6 and GPT-6.2 Sol found a test synchronization gap, premature events when nested in an outer transaction, and
misclassified future-month database errors. The test was strengthened, nested calls are rejected before writes,
and database failures return 500; both reviewers confirmed their findings resolved. The implementation used Auto,
so its model family and a cross-family distinction from the reviewers remain unverified. Activity logging remains
best effort after commit. The update-with-people path is still non-atomic, and is separate P1-T work. The expense
controller's existing error handling is tracked by P1-E.

An agent-operated two-page check used an isolated synthetic database and production-built frontend: creating a
medical expense assigned to a synthetic person in one page updated the second page's expense, person and totals
without a reload. The user subsequently confirmed the human check passed: page two updated without a reload.
The isolated preview was stopped and removed. The full backend suite was stopped after four suites timed out;
the full-suite result is unresolved. The four timed-out suites passed individually and sequentially: prediction
core PBT 11/11, fixed-expense PBT 10/10, expense-controller PBT 8/8, and loan-balance activity integration 10/10.
Their isolated passes do not establish the timeout cause.

Retrospective synthetic write latency comparison: the baseline service from `9f4c69f4` and final service shared
the current facade and an isolated file-backed test database, with alternating order, 10 warmups and five rounds
of 50 samples per variant. Median-of-round p50/p95 milliseconds before → after: single month 20.6062/27.5856 →
14.4049/20.9837; two future months 71.5849/88.7036 → 34.5795/47.5772. Activity logging ran without SSE
clients. The gate specifies no regression but no numeric tolerance; this local synthetic comparison shows none
for these cases and does not establish production latency or concurrent throughput.

**In review: P1-E `fixedExpenseController` (2026-12-25).** The user authorized retrospective synthetic baselines for
this work only; characterization and measurements were performed after implementation, not before. Eleven route
characterization cases pass against the original controller and the modified controller. With an isolated synthetic
database, one 100-request read run measured p50/p95 3.369/5.831 ms before and 3.574/4.622 ms after, with two queries
per request; this small sample does not establish production performance. Synthetic create, update, carry-forward and
delete each emitted one activity event and one broadcast before and after; observed row-count changes were +1, 0,
+1 and -1 respectively, and the update response contained the changed amount. Controller catches 125 → 119 and
`status(400)` calls 231 → 217. In two browser pages against the isolated slice and synthetic data, create, update and
delete refreshed the other page's summary; the browser controls were agent-driven and the select fields were set by
script. The user subsequently confirmed a separate manual two-page create, update and delete check passed using a
fresh synthetic database. Independent review found no significant remaining issues; the reviewer model family could
not be verified, and the user accepted that exception for #36 only. Strict whole-string numeric validation and
create-year bounds remain P1-V; this slice does not claim to implement them. The 0.205 ms higher synthetic read p50 is
accepted for safer error handling: p95 decreased, query count was unchanged, and the sample is too small to establish
production performance. The pre-existing non-atomic fixed-expense carry-forward remains for P1-T.

P1-E `incomeController` pre-implementation baseline: 113 controller message matches, 131 catches, 246
`status(400)` calls and 64 unrounded SQL sums; touched-file ESLint had no warnings. Thirteen real-server
route characterizations passed before implementation. In a user-authorized, network-disabled helper with
a verified read-only production volume, an isolated router ran against a disposable SQLite snapshot without
app-wide middleware. Median p50/p95 of five 250-sample rounds (ms): monthly 1.9222/3.5381, annual
0.9051/1.6978; 4 and 1 queries per request respectively. Only aggregate timing and query counts were emitted.

The income slice's pre-change characterization covers write results and activity events, but did not record numeric
row, event and SSE-broadcast counts before implementation. In a retrospective synthetic comparison, create, update,
copy-one and delete each affected one row, emitted one activity event and invoked one broadcast in both versions.
The user accepted these retrospective counts as the G1 baseline for #35 only. The user also accepted its automated
two-browser synthetic check instead of the G3 manual check. Neither exception changes the actual test timing or method.
The independent review found no significant issue; reviewer family was unavailable, and the user confirmed the
one-work reviewer-family exception covers this slice.

P1-M1.1 fixed-expense aggregates pre-implementation baseline: unrounded SQL sums 67; touched-file ESLint
had no warnings. In a user-authorized, network-disabled helper with a verified read-only production volume,
the unmodified repository ran against a disposable SQLite snapshot. Median p50/p95 of five 250-sample rounds
(ms): total 0.2597/0.5485, category 0.2479/0.4152, payment type 0.2274/0.4080; each issued one query.
Only aggregate timing and query counts were emitted. The verified helper and its snapshot were removed
after the same-snapshot comparison.

For #33 only, the user accepted the retrospective same-snapshot benchmark as a G1 ordering exception.
It was performed after implementation; no pre-code production-copy baseline was recorded.

**Auth slice G3 self-audit:** Correctness: no money or date logic changed. Errors: auth's explicit-status and logging
compatibility exception and two best-effort catches are recorded below. Data/DB: no queries, schema, or transactions
changed. Security: route mounts, password verification, tokens, cookies, guards and limits are unchanged; independent
security review completed. Performance: read query counts and synthetic timings are below. Frontend state, accessibility,
UI/theme and browser checks: N/A; no frontend change or auth SSE broadcast. Events/sync: synthetic write and event counts
match below. Observability: existing auth logging preserved. Code standard/public-grade: full diff reviewed independently;
remaining error-policy gaps are recorded below. Docs: backend instructions and this plan updated; API and feature
behavior, schema and user guide unchanged.

Auth G6: the focused route, middleware and service suites passed 134/134; the auth service and middleware property
suites passed 16/16. CI, PR review comments and CodeQL remain to be checked after opening the PR.

**Backup slice G3 self-audit:** Correctness: a backup time is validated before it is saved and when it is loaded. Errors:
the controller has no `catch`; every handler uses `asyncHandler` and the services throw `fail()`. Behaviour changes:
service 400s raised during a restore stay 400 (were 500) and constraint errors get the central 409/400; unexpected
settings errors are a generic 500 (were a 400 with the raw text), while an invalid time, folder, missing body or empty
object is a 400 that saves nothing; a restore without a body is a 400; a failed temporary-file cleanup is logged and no
longer fails the request; a transfer that breaks partway closes the connection; downloads send `Content-Length`.
Data/DB: no schema or query change. Security: separate review below. Frontend, accessibility and browser checks: N/A, no
frontend change. Events/sync and performance: figures below. Docs: API documentation, backend instructions, technical
debt and audit skill updated.

Backup G6: the backup suites passed 133/133 on Node 22 and, before the last download fixes, the rest of the
backend 4662/4663 on Node 24; one expense property test timed out under
parallel load and its suite passed 8/8 in two separate runs. Frontend 3123 passed, 7 skipped; build and lint passed.
`run-test-summary.ps1` was stopped after 30 minutes, so the same suites were run split the way CI splits them.

| Date | Slice | PR | Baseline → after | Review (H/M fixed, L accepted) | Found, not fixed → destination |
|---|---|---|---|---|---|
| 2027-01-02 | P2.3 payment methods (1 of 8) | #61 | Characterization committed first. Payment methods load through query hooks and change through `useMutation` + invalidation; `paymentMethodsRefreshTrigger` and `SharedDataBridge` are gone. **Boundary:** payment methods = the list, active list, single method, display names and their create/update/activate writes, wherever they are called; cards = statements, payments, billing cycles and `CreditCardDetailView`'s own loader. The card row's cycle status moved too, because half of a joint loader would have stayed an effect. `GET /api/payment-methods` requests before → after: page load 3 → 1; method changed elsewhere 1 → 1 (two screens stayed stale before); rename on the Financial screen 2 → 1; expense added elsewhere 0 → 1 (balances now follow); before a password login 1 refused → 0; log in again 2 → 1. Lint warnings 459 → 455 (CI cap lowered); arch counts unchanged. Bundle: entry JS 321.8 → 328.2 kB (budget 340), initial JS 550.8 → 557.2 kB (600), CSS 283.9 kB unchanged. React commits over 12 scenarios with staggered responses 172 → 174; measured before the review fixes, and one old scenario may be cut short. Checked in a browser on a production build with an empty synthetic database: two windows, login, failed load, 375/800/1280 px in both themes, and adding, renaming and deactivating a method by keyboard only. **Behaviour changes:** see the three change files; also, the expense list's method filter holds the method's id, and the Financial screen warns when a methods refresh fails. | Implementation: Claude Opus 5.6. Cross-family review: GPT-6.3 Astra. All High and Medium findings fixed: round one 9 (5 High: mostly forms and filters losing or replacing a method that changed underneath), round two 5 (1 High: saving after a failed refresh), round three clean. A separate code-standard pass found 2 Medium (card requests not cancelled, the Inactive tab requesting active cards' balances), fixed and confirmed. Security review (Gemini 4 Neon): nothing found. Merging #62's Income Tax edit fix was reviewed again by GPT-6.3 Astra: 1 High (from #62: an expense that loads late replaced the form of the one clicked after it), 2 Medium, 2 Low; four fixed. Its rechecks found 3 more Medium late-load and late-save races, fixed, and 2 logged. Accepted, Medium: a saved method's remembered card type can be out of date, which needs a type change outside the app and then a failed lookup. | Editing a medical expense from the Income Tax screen cleared its insurance details and original cost → fixed in #62. On that screen, a cancelled save keeps the next form's Save disabled and reloads the report over it, and a form still loading opens after the year changes; cancelling leaves the allocation window open → P2.3 (expenses). Local expense changes don't invalidate queries yet → P2.3 (expenses). The monthly summary's per-method totals keep an old name after a rename until the next reload → P2.3 (expenses). Nothing reads `budgets` from `SharedDataContext` → P2.3 (people/budgets). Renaming a method chosen in an open fixed expense form makes its save fail → P2.3 (income/fixed). At 375 px the Financial card table hides card names → P4-B. |
| 2027-01-02 | P1-E `budgetController` | #66 | 41 characterization tests through `server.js` committed first and passing on the old code. Controller 426 → 151 lines; `catch` 88 → 80, message matches 87 → 73, `status(400)` 177 → 153 (budget tightened); the 8 handlers have no `try/catch`. The service and `parseYearMonth` throw `fail()` with a `code`, which one controller-local wrapper sends as the unchanged `{ error: { code, message[, details] } }` body. Unexpected errors keep each route's old answer and are now logged. Statuses and bodies unchanged; no existing assertion changes (unit mocks now throw typed errors). Lint 0 errors, 455 warnings unchanged. Synthetic-only (72 budgets, 1,440 expenses): queries list 7, summary 7, 12-month history 84, suggest 6, create 2, update 4, copy 4, delete 3, all unchanged, as are rows written, events and broadcasts. p50/p95 ms before → after: list 5.2/9.9 → 5.6/8.1, summary 6.5/9.2 → 5.5/7.5, history 56.8/86.0 → 43.1/58.4, suggest 8.5/16.0 → 6.9/11.2 (run-to-run noise; no production-volume claim). | Implementation: Claude Sonnet 5.6. Cross-family review: GPT-6.1 Sol, no significant issues. Security review N/A (no auth, upload, file, SQL, Plaid or backup code changed). | Kept and pinned by the new tests: create/update/copy answer unexpected errors as 400 with their text, and the other five routes put it in their 500 body, in production too → P1-E behaviour follow-up. A string `limit` is stored and then answered 400 with no activity event, and a request without a body answers with the raw `TypeError` text → P1-V budget schemas. |
| 2027-01-02 | P1-E `loanBalanceController` | #59 | 40 characterization tests through `server.js` passed and were committed before implementation (`c51a722b`). Controller catches 4 → 0 (global 92 → 88, budget tightened); message matches 0 → 0 (global 87); `status(400)` 177 unchanged. Controller 182 → 165 lines. Local 400/404 responses remain inline: otherwise the compatibility handler would turn them into 500s. All six routes use `asyncHandler` exactly once; four keep the old forced-500 service-error status while central middleware logs/formats. Create/update preserve existing `fail()` statuses. Statuses/bodies unchanged; zero existing assertion changes. Focused backend 10 suites/267 tests pass; root lint 0 errors/459 warnings, touched files 0 warnings; architecture and PBT/personal-data guards pass. Synthetic-only baseline: 10 LOC loans, 1,200 manual snapshots, no payments; five alternating rounds of 25 request pairs/path on the same DB. Median-of-round p50/p95 ms before → after: history 5.318/8.491 → 5.064/7.058 (1 query), total debt 14.705/19.334 → 14.114/19.013 (2), existing failed monthly GET 3.011/4.556 → 3.294/4.188 (0). The failed path's 0.283 ms median increase is accepted for the added central error traversal; p95 decreased. Separate-process timings were noisy; no production-volume or mortgage-performance claim. Synthetic POST/PUT/DELETE before and after: 201/200/200, net balance rows 1,200 → 1,200, 2 update events + 1 delete event, 3 broadcasts. | Gemini 4 Hydrogen independent final code/readability review: no significant findings; compatibility, single wrapping and development disclosure checked. Security review N/A (no auth, uploads, files, SQL or shared middleware changed). | `loanBalanceService.getBalanceForMonth` is absent: valid monthly GET returns 500, explicitly characterized and unchanged → P1-E behaviour follow-up. Forced-500 route compatibility and inline local errors → P1-E end-state policy; stricter parsing remains P1-V. |
| 2026-12-31 | P2.2 SSE → query invalidation | #52 | Characterization committed first. Sync events now invalidate queries, and every screen in the AC refreshes while open. `frontend.windowCustomEvents` 18 → 17; `componentFilesOver400Lines` 24 and lint warnings 459 unchanged. Bundle: entry JS 318.2 → 319.2 kB (budget 340), initial JS 547.2 → 548.2 kB (600), CSS 283.6 kB unchanged; the growth is the reload tracking. React Profiler commits and request counts on open were not measured; screens load on open as before, and a sync event now costs one reload per open screen. No CSS or markup changed, so the theme and width checks are N/A. Synthetic data only. A real browser on an empty isolated config showed changes made by a second client appearing live in the Income and Fixed Expenses editors and the loan and investment detail views; the other screens are covered by automated tests only. Targeted tests only, as the user directed: frontend 66 files/667 tests, backend 9 suites/67 tests; full suites run in CI. **Behaviour changes:** background reloads show no spinner or error; screens and queries also receive the SSE context types; the backend ends a dropped stream so the browser reconnects, and each reconnection refreshes everything; the fixed expense list reloads after its own writes; an investment deleted elsewhere closes its detail view; loan and investment forms stay disabled during a write. **Changed tests:** `useDataSync` tests need a `QueryProvider`; visibility and preservation tests expect the context types to be announced; the bank confirmation edit test returns the renamed entry from the reload; the card balance check tests announce changes as `useDataSync` does instead of dispatching a bare window event (the targeted run missed this file and PR CI caught it). | Implementation: Claude Sonnet 5.6. Cross-family review: GPT-6.3 Astra, four rounds. First pass 9 findings, 8 fixed; the ninth (old history shown after switching records) is unreachable from the UI and unchanged from `main`. Re-check 4 findings (1 High, 3 Medium), all fixed: background reloads could re-enable a form during a write, restore deleted entries or apply an older response. Third round 1 Medium (a failed badge reload cleared the linked expense count), fixed. Last round: no significant issues. Security review N/A: no auth, upload, file, SQL, Plaid or backup code changed. | Credit card balances on the Overview payment methods section do not refresh on expense changes → P2.3 (payment methods). Line of credit bank draws are not reloaded on a sync event → P2.3 (loans). Overview totals reloads are not latest-wins (also on `main`) → P2.3. |
| 2026-12-31 | P1-E `creditCardPaymentController` | #53 | Characterization committed first (58 route tests through `server.js`). Controller `catch` 99 → 94, message matches 100 → 87, `status(400)` 193 → 179; lint 459 → 459. Four handlers share `controllers/creditCardRouteSupport.js` with the statement controller; the service throws `fail()`. Query counts unchanged (history 3, range 5, total 3, record 8, delete 9); write effects unchanged (record: 1 row, 2 events, 2 broadcasts; delete: 1 row, 1 event, 1 broadcast). User-approved synthetic-only latency baseline (10 cards × 200 payments, p50 4–14 ms before and after; differences within run-to-run noise), no production-volume claim. User-approved behaviour changes: notes over 500 characters alone 500 → 400; an unexpected error whose text matched the old words 400/404 → fixed 500; a card removed while the bank import records its payment 400 → 404 (the payment route already answered 404). The shared wrapper also logs early 400/404 refusals at error level, as statements do | Implementer Claude Sonnet 5.6, reviewer GPT-6.3 Astra: 3 Medium fixed (matched-word errors untested, bank import routes untested over HTTP, wrong payment response examples), 1 Low accepted (older `created_at` examples show ISO format). G3 `security-review`: the GPT-6.3 Astra run declined; a user-approved retry on the default model found nothing | A recorded payment is logged twice (`credit_card_payment_added` and `_recorded`) → P5-B. Deleting with payment method or payment ID 0 answers 500, unlike the other routes → P1-V ID schema. The payment form's notes field has no `maxLength` → P1-V |
| 2026-12-31 | P1-E `creditCardStatementController` | #50 | Characterization through `server.js` committed before implementation; no existing assertion changed. Controller catches 103 → 99, message matches 113 → 100, `status(400)` 207 → 193; root lint 0 errors, warnings 460 → 459 (the service's unused import; CI cap lowered). The handlers answer their own errors through a small wrapper, because these routes send `{ success: false, error }` with a fixed message per action, which the central handler does not produce. Synthetic data only, approved by the user for this PR; two runs each, p50/p95 ms before → after: upload (n=100) 12.30/16.38, 12.02/20.71 → 13.51/97.22, 12.39/19.78; list of 110 (n=300) 6.26/11.50, 5.09/7.31 → 5.00/10.33, 5.91/9.78; download (n=300) 4.47/8.09, 5.39/10.06 → 5.44/8.96, 5.32/7.53; delete (n=100) 8.74/12.84, 9.22/13.30 → 9.62/13.66, 9.68/13.09. The 97 ms upload outlier did not repeat. Queries per request are unchanged (upload 4, list 3, download 2, delete 6), as are rows written and SSE broadcasts. Production performance is unverified. **Behaviour changes, accepted by the user:** statuses no longer come from error text, so an unexpected error whose text happened to contain words such as "not found", "Invalid", "storage" or "permission" gets the fixed 500 (a file missing at the content check is now 400, not 404). The user also chose to fix existing problems here: a download that fails part way cuts the connection instead of hanging, the file is closed when the client leaves, a read failure before the first byte is sent as JSON without download or cache headers, and the full-disk 507 no longer shows a server path. | Implementation: Claude Sonnet 5.6. Cross-family review: GPT-6.3 Astra, two rounds. Fixed after checking against the source: an upload without a body changing from 500 to 400, a late close error able to cut a keep-alive connection, and a test that could hang Jest. Accepted: expected 4xx errors are now logged, as the central handler does. Security review: one existing Low (path in the 507), fixed; no findings on the follow-up. | Same stream handling for invoice and billing-cycle downloads → `docs/TECH-DEBT.md`. The upload response omits `createdAt`, and a statement ID that reaches the service as 0 still answers 500 → P1-V. |
| 2026-12-31 | P1-E `backupController` | #49 | Characterization through `server.js` committed before implementation. Controller catches 113 → 103, `status(400)` 217 → 208, controllers importing the database 1 → 0, message matches 113 → 113; root lint 0 errors/464 warnings, unchanged. Synthetic data only (100 invoices, 10.3 MB archive), two alternating runs, p50 before → after: config 0.7/0.4 → 0.4/0.4 ms, list 1.1/0.6 → 0.5/0.6 ms, stats 10.7/8.3 → 8.0/8.5 ms (3 queries), download 501/460 → 461/523 ms (3 queries): no regression seen, within run-to-run noise. The final download code was measured again after review round 5, with 100 alternating request pairs against `main`: p50 810 → 787 ms on Node 22 and 606 → 608 ms on Node 24, no regression. Events and broadcasts are identical before and after: a changed setting, manual backup, download and each of the three restore paths produce one event and one broadcast, an unchanged setting none. **Open at review:** the G1 production-copy latency baseline was not taken, because production data access was not authorized for this slice. **Merged in #49 (7b147977):** the user accepted the synthetic-only baseline for #49 only, and approved dismissing CodeQL alerts 58 and 59 as false positives. | Implementation: Claude Opus 5.6. Cross-family review: GPT-6.3 Astra, six rounds, the last with no High or Medium left; its one Low (a test socket left open) is fixed. Fixed after checking against the source: 2 High (a client leaving while the archive is built left the file open; startup cleanup could match directories of other installations) and 12 Medium (cancelled and conditional downloads, empty settings body, lost error message, unhandled close error, connection left open after a read error, a late close error ending another response, and four test gaps). CI on Node 22 also found a leak that local runs on Node 24 had not: a download waiting behind another one on the same connection stayed on disk when the client left. Security review: 4 Low; the user chose to fix one here (downloads left behind when the server stops) and log three. | Restore archive validation, download limits, unpacked-size check and damaged-archive message for stored backups, a download counting as that night's backup, and scheduler restart after restoring settings → `docs/TECH-DEBT.md`. Validation of the remaining settings fields and the raw file-system text in the "cannot use this folder" 400 → P1-V. |
| 2026-12-30 | P1-E `authController` | #47 | Characterization committed before implementation; 75 auth tests passed on current main before changes, and 134 focused tests passed after. The post-header characterization was adapted from a direct controller call to the real router and error middleware because the catch moved; both old and new implementations abort the response and log the same two errors. Controller catches 119 → 113, message matches 113 → 113, `status(400)` 217 → 217; touched-file lint 0 warnings, root lint 0 errors/464 warnings. With isolated synthetic data and 10 warmups + 100 requests through `server.js`, p50/p95 before → after: status 9.955/22.363 → 4.412/8.276 ms (one query), refresh 5.954/11.155 → 5.144/8.084 ms (two queries). Separate runs were noisy and do not establish production performance. User authorized synthetic-only baselines; no production data was used. Successful login, logout, password change and removal each produced respectively 1, 2, 2, 2 changed SQLite rows, one activity event and no SSE broadcast, before and after. `arch:tighten`, `arch:check`, and PBT guardrails pass. | Claude Sonnet 5.6 found two Low test/documentation gaps; GPT-6.2 Sol found a Medium post-header test gap. The tests and this log were corrected; both follow-up reviews found no significant issues, and the security review found no vulnerabilities. Auto's implementation family is unknown, so cross-family distinction is unverified. | The router-local compatibility handler deliberately preserves explicit-status responses (including the existing `Admin user not found` 500), operation-specific logging, and generic unexpected 500s in development. It does not use central constraint mapping; logout retains two best-effort catches for revocation and event logging. Revisit this exception, explicit 5xx disclosure, and forwarding the original post-header error without retrying a response as part of P1-E's end-state policy, rather than silently changing auth behavior here. |
| 2026-12-31 | P1-M1.1 `loanRepository` + dependent balance paths | #41 | **Behaviour:** a made-up $100 loan with a legacy $10.125 payment shows $89.88 in list, summary, detail, history and payment editing. Nullable `loan_balances.exact_remaining_balance` (append-only migration) keeps generated mortgage snapshots exact; existing rows are not rewritten. A balance that depends on an unusable stored amount or rate shows as unavailable instead of a wrong number. `GET /api/expenses/summary` now returns month-end loan balances for past months (user decision); no screen shows that value. **Metrics:** unrounded SQL sums 59 → 55, `status(400)` 208 → 207, lint warnings 464 → 460 (cap lowered); controller catches stay at 103. **G4, not a clean pass:** monthly summary, main → branch, median p50/p95 ms (queries): exact auto snapshots 6.31/8.17 → 7.24/12.54 (15 → 15), manual snapshots 6.02/8.46 → 6.21/9.55 (15 → 15), legacy snapshots without exact values 5.70/7.67 → 9.37/13.76 (15 → 16). Synthetic data: 2 mortgages × 240 snapshots, 4 loans × 60 payments, 19,200 expenses; 5 alternating rounds of 300 samples; rounds were noisy, so the values are approximate. Optimization first brought the branch down from 14.18/19.03 and 18.76/25.61 ms at 17 queries. Query plans changed: main materializes window functions over `loan_balances`; the branch uses correlated index lookups. The user accepted the remaining cost with this justification: it pays for the checks that stop a generated snapshot from hiding an invalid history, and a mortgage leaves the legacy path once a new payment writes exact snapshots. **Data provenance:** the published figures are synthetic. The user also authorized measuring on a disposable local production copy; that was done, the copy was removed and its removal checked, and its results are not published. **Tests:** backend unit 3,874, PBT 1,106, backup 133; frontend 3,164 passed and 7 skipped, after one unrelated timing failure in `ExpenseForm.dataPreservation` that passed alone and on the rerun. Affected screens checked on a production build at 375/800/1280 px; keyboard access was checked from structure and focusability, not real key presses. | Claude Sonnet 5.6, GPT-6.2 Sol and a security review, all read-only. High/Medium findings were reproduced first; those caused by this slice are fixed, mostly invalid histories that a newer snapshot could hide. One High (snapshot rebuild race) also exists on main and is deferred. The security review found no vulnerabilities in the change. Implementation used gpt-6-luna and claude-opus-5.6, with earlier work recorded only as Auto, so each reviewer shares a family with one known implementer and covers the other's. The PR description records which commit each reviewer covered. | Snapshot rebuild race → P1-T. Impossible and malformed payment dates → P1-V. Raw error text in `loanBalanceController` → P1-E. Edit-preview bug, Rate History `NaN%` and the missing minus sign on negative net worth → `docs/TECH-DEBT.md`. |
| 2026-12-25 | P1-M1.1 `paymentMethodRepository` | #40 | Unrounded SQL sums 61 → 59; touched-file ESLint 0 warnings; root ESLint 0 errors/464 warnings. Group/date characterization passed and was committed before the behavior change; exact-cent regression reproduced `0.1 + 0.2` as `0.30000000000000004` before the fix, and randomized real-SQLite group totals passed after rounding. Repository and caller suites: 21/21. Synthetic baseline before implementation: 5,000 expense rows + 5,000 payment rows across 10 methods; one query; p50/p95 2.4206/2.9718 ms. User approved this synthetic-only baseline in place of the G1 production-copy baseline for PR #40 only; no production data was accessed. Same-database alternating comparison: 2.6085/4.5445 → 2.6574/4.638 ms; one query; normalized query-plan details unchanged. The sub-0.1 ms median differences are accepted for cent-correct results; production-volume performance remains unverified. `arch:tighten`, `arch:check`, and PBT guardrails pass. | Independent read-only code reviews by Claude Sonnet 5.6 and GPT-6.2 Sol: no actionable findings. Sonnet review also reran the two rounding suites (2 suites/3 tests), which passed. SQL security review: no vulnerabilities found. The Auto implementation's concrete model family remains undisclosed, so whether either reviewer differs from it cannot be verified. | `paymentMethodService.getAllWithExpenseCounts` strips both internal aggregate values; removing those computations is outside this repository-only slice → P1-M1 follow-up. |
| 2026-12-25 | P1-M1.1 `loanPaymentRepository` | #38 | Unrounded SQL sums 64 → 61; touched-file lint 0 warnings, root lint 0 errors/464 warnings. Characterization was committed before implementation; an earlier draft preceded it, was not applied or verified. Exact-cent regression reproduced 0.1 + 0.2 drift before implementation; randomized real-SQLite tests cover loan/month groups, empty results and month boundaries. A debt-trend regression for a $32.02 anchor and exact-cent payoff failed before the fix (loan_count 1 while total_debt rounded to 0); grouped payments and running balances now use integer cents. A balance-discrepancy regression confirmed one cent remains within tolerance and two cents is a discrepancy; comparisons now use integer cents. Repository, caller and balance-calculation suites passed 67/67. User-approved retrospective synthetic baseline exception: no production data used; 5,000 synthetic rows, median of five rounds × 250 samples, p50/p95 before → after (ms): total 0.1054/0.1836 → 0.1059/0.1949; monthly 5.8100/8.5239 → 5.3724/7.8539; after-month 0.1825/0.3194 → 0.2054/0.4249. One query each; query plans match. The after-month p95 increase of 0.1055 ms is accepted for cent-correct results; production-volume performance remains unverified. | Claude Sonnet 5.6 final review: no actionable findings. GPT-6.2 Sol reported two Medium caller precision issues; both were reproduced and fixed with regression tests; final review found no remaining significant issues. SQL security review found no vulnerabilities. Implementation used Auto; its model family is unknown, so no cross-family claim is made. | Remaining aggregates and service/client money math → P1-M1; P1-M2 waits for all M1 slices. |
| 2026-12-24 | P1-E `incomeController` (+ `incomeService` validation) | #35 | Controller message matches 113 → 113, catches 131 → 125, `status(400)` 246 → 231; unrounded sums remain 64. Thirteen real-server characterization cases passed before implementation; missing bodies and non-scalar inputs now produce safe validation errors, and unexpected write failures return generic 500s. After merging #26, focused income and bank-import suites passed 131/131; root lint passed with 464 warnings and touched-file lint was clean. Architecture ratchet and PBT guards pass. In three alternating same-snapshot comparisons, median p50/p95 before → after (ms): monthly 2.1861/3.4179 → 2.0755/3.3742, annual 0.9617/1.5340 → 0.9572/1.7039. The annual p95 increase of 0.1699 ms varied across runs; an additional final-code run measured 1.0297 ms. Query counts remained 4 and 1. The network-disabled, read-only helper and disposable snapshot were removed; only aggregate timings and query counts were emitted. The user accepted retrospective synthetic write/event/broadcast counts as a #35-only G1 exception. Two independently visible synthetic browser pages using the production-built frontend: creating $123.45 income in one delivered one income sync event to the other, whose displayed monthly income changed from $0.00 to $123.45. This check was automated, not manual; the user accepted it as a #35-only G3 exception. Synthetic data, helper processes and build were removed. | Independent code review: no significant issues. Reviewer family unavailable; the user confirmed the one-work exception covers this slice, without claiming verified model-family difference. | Shared request schemas and stricter path parsing → P1-V. |
| 2026-12-24 | P1-T F4 verification | #26 | In-memory replay at `24e6b02a`: dirty read and lost ordinary write. With the extracted gate: no dirty row and the outside write persisted. 268 tests across 16 suites passed, plus lint, architecture budget and PBT guardrails. Shutdown regression: native handle stayed open before the fix; close and busy-retry tests now pass (66 tests in 5 focused suites). | Gemini 4 Hydrogen found a Medium shutdown race. Reproduced and fixed: reject late prepares, drain finalizers, and retain the handle if native close fails. | No change to the managed-connection scope. |
| 2026-12-24 | P1-M1.1 `fixedExpenseRepository` | pending | Unrounded SQL sums 67 → 64. Test-first characterization covers empty months and category/payment grouping. Before implementation, a 0.1 + 0.2 regression reproduced binary float drift; exact-cent and randomized grouping tests now pass. Focused repository/service tests: 56/56; root lint: 0 errors, 464 warnings; touched files: 0 warnings. The pre-implementation production-copy baseline is recorded above. A subsequent same-snapshot comparison of before → after, median p50/p95 of five 250-sample rounds (ms): total 0.1611/0.3437 → 0.1596/0.3240, category 0.1803/0.3558 → 0.1976/0.3895, payment 0.1611/0.3375 → 0.1603/0.3512. Category p95 increased 0.0337 ms and payment p95 increased 0.0137 ms; these sub-millisecond differences are accepted for correct rounding and no additional queries. The verified network-disabled helper and snapshot were removed; only aggregate timings and query counts were emitted. | Independent code review: no significant issues; model-family identity remains unavailable under the user-approved exception. | Other repository aggregates and service/client money math → P1-M1; P1-M2 waits for all M1 slices. |
| 2026-12-24 | P1-E `investmentValueController` (+ `investmentValueService` validation) | #33 | After #32: controller catches 136 → 131, `status(400)` 256 → 246; message matches remain 113 and unrounded SQL sums remain 67. Ten route-characterization tests passed before implementation. Missing bodies now return safe 400 errors; unexpected POST/PUT failures return a generic 500 rather than exposing internal text as a 400. Zero IDs in history/delete return 400 instead of 500, and non-scalar numeric fields return safe validation errors. Before integration, focused route/service/PBT tests passed 49/49; after integration, route/activity/PBT tests passed 32/32 and the backend unit suite passed 3,511/3,511. The audit skill records the non-scalar coercion pattern. Authorized production-copy benchmark, isolated router without app-wide middleware: retrospective pre-change and current code on the same disposable snapshot; median of five rounds × 250 samples, p50/p95 before → after: history 1.3294/2.2461 → 1.2350/2.3303 ms, month 0.9907/1.5857 → 0.9226/1.5409 ms. One query/request in both versions. History p95 rose 0.0842 ms; a separate 750-sample run varied more, so a small regression cannot be ruled out. The wrapper adds no query; this sub-millisecond difference is accepted against the safer error handling. The production volume was verified read-only in a network-disabled helper, and its disposable snapshot and helper were removed. The baseline was reconstructed after implementation, not recorded before coding. | Independent review found a Medium coercion regression (malformed objects caused 500); fixed with route tests. A narrowly scoped follow-up found no actionable findings. Reviewer family remains unavailable under the user-approved exception. | Strict whole-string path IDs and shared request schemas → P1-V; the existing controller-to-repository import → P5-D. |
| 2026-12-24 | P1-M1.1 `allocationRepository` | #32 | `backend.sqlSumWithoutRound` 68 → 67. The inclusive-range and empty-month characterization passed before implementation; 0.1 + 0.2 reproduced floating-point drift and now equals 0.3. Randomized cent-sum grouping, allocation service and planned-savings suites passed 29/29. On 5,000 synthetic rows, 200 samples per query after warm-up: p50/p95 before 1.952/3.255 ms, rounded 2.032/3.314 ms; the query plans are identical. No production data was used. | Independent code review: no significant issues; model-family identity remains unavailable under the user-approved exception. | Remaining aggregates and service/client money math → P1-M1; P1-M2 waits for all M1 slices. |
| 2026-12-24 | P1-E `activityLogController` (+ activity-log and retention-settings service validation) | #31 | Current-main baseline → after: controller message matches 116 → 113, catches 140 → 136, `status(400)` 261 → 256; `sqlSumWithoutRound` remains 68. Eleven existing route-characterization cases passed before implementation; an empty request body exposed a 500 and now returns 400. The handlers use `asyncHandler`; expected validation errors use `fail()`, and legacy safe 500 messages remain unchanged. After integrating v2.0.2, focused controller/service/PBT tests passed 164/164; two activity-service integration suites passed 15/15 separately. Root lint passed with 0 errors and 464 warnings; `arch:tighten`, `arch:check`, PBT guardrails, and change-file validation passed. A full local unit run had 6 failing suites (12 tests); the two affected activity-service suites passed separately. PR backend unit and PBT shards passed. | Independent code review: no significant issues; model-family identity remains unavailable under the user-approved exception. | Shared request schemas and stricter pagination parsing remain P1-V, after all P1-E slices. Local full-suite failures are recorded in the PR; corresponding CI shards passed. |
| 2026-12-24 | P1-E `merchantAnalyticsController` (+ `merchantAnalyticsService` validation) | #27 | Current-main baseline → after: controller message matches 116 → 116, catches 144 → 140, `status(400)` 266 → 261; `sqlSumWithoutRound` remains 68. Route characterization tests passed 11/11 before and after the migration; merchant service PBT suites 3/3 with 12/12 tests. The controller now uses `asyncHandler`; expected period/sort/month and not-found failures use typed service errors; unexpected failures retain generic 500 responses. `npm run test:unit:parallel`: 231/231 suites and 3,479/3,479 tests; root lint passes with 0 errors, `arch:tighten`/`arch:check` and PBT guardrails pass. | Independent code review: no actionable findings; model-family identity remains unavailable under the user-approved exception. | Shared request schemas and repository-side month-range validation (R14) remain P1-V, after all P1-E slices. |
| 2026-12-24 | P1-E `investmentController` (+ `investmentService` validation) | #25 | Current-main baseline after #23 → after: controller message matches 116 → 116, catches 148 → 144, `status(400)` 272 → 266; `sqlSumWithoutRound` remains 68. The 14 route characterization tests passed before implementation; focused route + service suites 65/65. Controller migration returns typed 400/404 errors through `fail()`/`asyncHandler`; unexpected failures return a generic 500 outside development. Root lint passed and touched-file ESLint is clean. `arch:tighten` + `arch:check` pass. Existing isolated read-only copy benchmark: 12 investments, 77 value rows, one query/request; p50/p95 before 0.563/6.407 ms, after 0.556/6.416 ms. No production data was modified and no names or amounts were output. After integrating #23, backend unit suite: 230/230 suites and 3,468/3,468 tests passed (214.156 s). The confirmed partial-numeric path-ID parsing pattern was added to the audit skill. | Independent review: one Medium fixed (strict positive, safe integer path IDs); model-family identity remains unverified under the user-approved exception. | Broader shared path/query/body schemas remain in P1-V, after all P1-E slices. |
| 2026-12-24 | P1-M1.1 `creditCardPaymentRepository` | #23 | `backend.sqlSumWithoutRound` 69 → 68; the existing inclusive-range/empty-result characterization passed before and after the change. The exact-cent case `0.1 + 0.2` failed before implementation and passes with SQL `ROUND`; targeted repository suites 6/6. Lint: 0 errors, 464 warnings; no touched-file warnings. Architecture ratchet and PBT guardrails pass. Two production data sources were opened read-only; only payment method ID, amount and date were copied to ephemeral in-memory SQLite. No values were output. One query per aggregate, query plan unchanged. Median-of-five p50/p95 (ms) across 250 samples per variant, before → after: memory copy 1 0.0391/0.0770 → 0.0383/0.0583; memory copy 2 0.0518/0.0931 → 0.0469/0.0981. No meaningful latency regression. | Independent code-review agent: no significant issues; security-review agent: no vulnerabilities. The user-approved one-work exception applies; implementation/reviewer model-family difference is unverified, so no cross-family claim is made. | Existing shared-connection transaction join/rollback risk remains tracked under P1-T/F4; this read-only slice does not change it or claim transaction isolation. |
| 2026-12-24 | P1-M1.1 `incomeRepository` | #659 | On integrated main (`c556c071`, including #657 and #658), `backend.sqlSumWithoutRound` 72 → 69; arch budget tightened to 69. Three income money sums use `roundMoney`/SQLite `ROUND`, with exact-cent property coverage including empty-result behavior. Characterization tests passed before implementation; targeted income suites 19/19. Lint: 0 errors, 464 warnings before and after; no touched-file warnings. `arch:check` and PBT guardrails pass. Read-only production-volume snapshot via an ephemeral network-disabled 1 CPU/256 MiB helper with a read-only volume mount; `VACUUM INTO` used helper overlay only, no production data changed, and no amounts/names were output. 301 rows; busiest month/year 9/73; one query per aggregate; five rounds × 250 samples/version. Median-of-five p50/p95 (ms), before → after: monthly gross 0.188/0.335 → 0.192/0.362; month category 0.239/0.501 → 0.235/0.468; yearly category/grand total 0.248/0.480 → 0.259/0.483. No meaningful latency regression. | Independent code-review agent: no significant issues found. User-approved model-family exception: implementation/reviewer family difference remains unverified; no cross-family claim is made. | Remaining unrounded SUMs in other repositories/services require classification and later M1.1 slices. M1.2/M1.3 remain pending; P1-M2 intentionally undecided until all M1 slices finish. |
| 2026-12-24 | P1-E `syncController` | #658 | Controller catch 149 → 148; message matches 116 → 116; status(400) 272 → 272; lint 464 → 464. Keepalive write failures remain locally handled in the SSE service because they occur after headers and outside the request handler; ticket and stream handlers use `asyncHandler`. Existing status codes, bodies and SSE lifecycle unchanged; real-server ticket failure characterization committed first. Focused suites 40/40. Production-copy read latency N/A: no data read path or SQL changed. Two browser tabs on a fresh isolated config: an expense created in one appeared in the other with the sync toast and updated total | code-review agent: no findings; implementation and reviewer model families unavailable, so cross-family review not verified | A keepalive write returning `false` removes a client without closing its stream, potentially leaving it connected but unable to receive broadcasts; an initial write failure after registration can leave a stale registry entry → P2.2. Gate remains incomplete until cross-family review is verified |
| 2026-12-24 | P1-T slice 1 (D8 decision; replacement for #24; F4 hardening) | #26 | `db.withTransaction` serializes per connection, joins nested calls and passes the real handle. `dbHelper` preserves legacy result shapes; detached joined work is awaited and the first nested failure wins. Original focused transaction, wrapper, migration and integrated investment/Plaid suites: 7 suites / 189 tests passed. F4 follow-up gates shared-connection reads/writes and prepared-statement methods, rejects raw transaction control, migrates the raw request transactions, and prevents reopening while close is pending. Regression suites: 9 suites / 55 tests passed, including independent-context commit/rollback, prepared writes/control, close/reopen, and synthetic password-update persistence. `npm run arch:tighten`, `npm run arch:check`, `npm run lint -- --quiet`, and the full-tree personal-data guard passed; no arch-budget change. All five branch-only commit snapshots passed the current personal-data guard. Read-only production volume, network-disabled 1 CPU/256 MiB helper; `VACUUM INTO` snapshot stayed in container overlay and only synthetic rows were used. Timing-only output, five rounds: median-of-round p50/p95 ms. Sequential (250 samples/version/round), before legacy `dbHelper.runInTransaction` → canonical adapter: 2.624/5.177 → 2.633/5.198. Four-way concurrent (25 batches/round): 13.446/27.224 → 13.331/26.095. No meaningful sequential regression; concurrent p95 improved 1.129 ms. | Initial security review: Medium, confidence 9/10, pre-existing ordinary-write enlistment risk. Follow-up code review identified the prepared-statement path; the gate now covers it, and focused follow-up code review found no significant residual issue. Implementation/reviewer model-family difference is unverified; no cross-family claim. | Unrelated work on the managed in-process connection can no longer join or be rolled back with another request transaction. No broader guarantee is claimed for unmanaged connections or other processes. `_createSingleExpense` atomicity and remaining adopter migrations stay in P1-T slices 2/3. |
| 2026-12-24 | P1-E `placeNameController` (+ `placeNameService.validateUpdates`) | #656 | Controller 66 → 20 lines; this slice reduced arch metrics: message matches 119 → 116, `catch` 153 → 151, `status(400)` 278 → 276. After #655 + #656 together: 116 message matches, 149 catches, 272 status(400) (budget tightened). ESLint 464 → 464. The service throws `fail(msg, 400)`; the controller has no `try/catch`. Error bodies `{error, message}` → `{error}`: a 400 now shows the specific message (was "Validation error"/"Invalid request"; `apiClient` reads `error`), and 500s are generic instead of echoing the exception text. A database error whose text contained "must be"/"cannot be" was a 400; it is a 500 now. `POST /standardize` without a JSON body: TypeError 500 → 400 (`req.body?.updates`). Characterization tests first (own commit), then 13 route-level tests through the real service and `errorHandler`; 11 fail on the old code. Place-name + activity-log bulk + errorHandler suites 112/112. PR #651 (place autocomplete) does not touch this controller or service | code-review agent: no High/Medium; 2 Low: `req.body` pattern wording in the audit skill (fixed), repository error wrapping not tracked (logged here) | `placeNameRepository.updatePlaceNamesTransaction` wraps sqlite errors in a new `Error` (drops `code`) and keeps going after a failed `BEGIN` → P1-T. Stale API section of `PLACE_NAME_STANDARDIZATION.md` → TECH-DEBT. Two new patterns added to the audit skill |
| 2026-12-24 | P1-E `reminderController` | #655 | Controller 64 → 30 lines: both handlers are `asyncHandler` + one `parseYearMonth` helper that throws `fail(…, 400)`; no `catch`, no `sendServerError`. arch: controller `catch` 153 → 151, `status(400)` 278 → 274 (message matches 119, unchanged: the controller had none); ESLint 464 → 464. Status codes and bodies unchanged (12 new route-level characterization tests, committed first and passing before and after); the only input that differs is a hex path segment (`/2026/0x3`), now a 400 because `parseInt` has radix 10 — no client sends one. Read path untouched (same service calls), so no latency baseline. Backend unit 3,365/3,365 | code-review agent: no issues (checked parity incl. the radix case, that `utils/validators.parseYearMonth` and `middleware/validateYearMonth` would change the 400 bodies, and the frontend callers only read `response.ok`) | Three year/month parsers with different messages and year ranges (`utils/validators.parseYearMonth`, `middleware/validateYearMonth`, this controller's) → P1-V `yearMonth` schema |
| 2026-12-12 | REL-B Upgrade notes since last seen (requested; not a plan slice) | pending | `useVersionUpgradeCheck` shows every release after `last_seen_version` up to the current one, newest first, compared numerically (1.10.0 > 1.9.1). Stale-bundle guard kept (no entry for the current version → no modal, last seen unchanged); a downgrade or unrecognised stored value shows the current release only. User Guide updated. Hook + modal + integration tests 28/28; the new skipped-releases test fails on the old hook | Review: no findings | None |
| 2026-12-12 | REL-A Change files (requested; not a plan slice) | #637 | Release notes now come from `.changes/*.json` written in each PR (`type` added/changed/fixed/security/removed, `summary`, optional `breaking`). `scripts/release-notes.js` validates them, derives the bump (breaking → major, added → minor, else patch) and renders the notes; `update-release-files.js` writes versions, `CHANGELOG.md` and `changelog.json` from them and deletes them; `release.yml` has no description input (`bump_type` AUTO default) and titles/bodies the PR from the notes; CI's GitHub Release body leads with them. New **Change File** workflow (`check-change-file.js`, runs on label changes, `no-changelog` label created). `CHANGELOG.md` history converted (87 free-text headings → `### Changed` bullets). Shared `ReleaseNotesEntry` renders both System → Updates and the upgrade modal by section (pulled forward from REL-B). Script tests 118/118; frontend system + upgrade suites 149/149; lint warnings 469 → 464 (CI cap lowered); `arrayIndexKeys` 38 → 33 (tightened). Entry chunk 272.9 → 284.0 kB is Rolldown inlining six small chunks the entry already imported statically (total JS −2.7 kB, six fewer requests) | Review: 1 Medium fixed (`security` notes were never shown in the app; now rendered via the shared component) | Make **Change File** a required check in the ruleset (owner setting) |
| 2026-12-12 | Changelog single source (+ dead `BackupSettings` removed) — not a plan slice, closes R17c early | pending | The in-app release notes were written three times per release (`changelog.js` data + hand-written JSX in `SystemModal` and in `BackupSettings`). Now `utils/changelog.json` holds the newest 10 (`IN_APP_RELEASES`), `SystemModal` renders it with a "Full release history" link to `CHANGELOG.md`, and the release script only updates the JSON. `BackupSettings.jsx` (1,861 lines) + CSS (1,602) + 2 test files were dead (never rendered since settings-system-restructure) and are deleted with their `ModalContext` flag. `SystemModal` 1,432 → 556 lines. `version-check.yml` and the pre-commit hook now compare version *values* (merge base vs branch / HEAD vs index) instead of grepping added lines, which also fixes a latent false positive. ESLint 489 → 469; hex 1,741 → 1,589; components > 400 lines 25 → 24; overlays 39 → 38; dialogs 11 → 10. Frontend 3,086/3,086; script tests 6/6; build and bundle budget OK; hook tested end to end (bump blocked, new JSON allowed). Browser check (dev server, both themes, 375 px): renders 10 entries + badge, no overflow; it caught the history link losing to `.settings-section p` and failing contrast with `--color-primary` (2.8:1 on white), now `--color-primary-text` (5.7:1 light / 6.8:1 dark); also fixed release notes garbled by a shell (`$0.00` → `\.00`) | code-review agent: no issues (1 wrong tab name in a test comment, fixed) | `SystemModal` ignores Escape → P3.3 (modal shell) |
| 2026-12-12 | P1-E `settingsController` (+ `settingsService.updateBusinessTimezone`) | #634 (released in 1.40.1) | Controller 31 → 17 lines; arch: message matches 120 → 119, `catch` 155 → 153, `status(400)` 280 → 278. The service throws `fail()` (400 invalid timezone, 500 save failure with a user-facing message); `getTimezone`'s catch was dead (the service returns the default on read errors). Tests now go through the route and `errorHandler` (7). Settings, service and error-handler suites: 150/150 | code-review agent: no issues (behaviour parity, mount path, no other consumer of the old messages; `SettingsModal` shows `err.error`) | None |
| 2026-12-11 | P1-E `billingCycleController` (+ `cycleCrudService`) | #632 | Controller 1,021 → 380 lines; arch: message matches 122 → 120, controller `catch` 170 → 157, `status(400)` 314 → 282, backend files > 800 lines 8 → 7; ESLint 490 → 489. **3 latent bugs fixed** (production data checked 2026-12-12: the create path has never been used, no cycle has a PDF, so none had hit the user): (1) `POST` billing cycle with a JSON body (no PDF) answered 400 because `validateUploadRequest` rejects non-multipart, since 2026-02; (2) a rejected update deleted the old statement PDF first (even another card's, given its `cycleId`), test proven to fail on the old code; (3) a non-numeric amount on update reached the DB as NaN. Error bodies `{success:false,error[,code]}` → `{error}` (no client reads `success`/`code`); 500s generic. New `test/runHandler.js` (handler errors → real `errorHandler`), `asyncHandler` returns its promise, new route-level supertest file (10 tests). Backend unit 3,322/3,326 (4 = `backupService.activityLog.integration`, environmental outside `test:backup:ci`), PBT 1,082/1,082 (excl. `activityLogService.cleanup`, see TECH-DEBT) | code-review agent: no issues; verified success bodies unchanged, parsing semantics, file ordering, `validateUploadRequest` removal (helmet sets its headers; multer filter/limits stay), no remaining `error.code` consumers. Two new patterns added to the audit skill | Frontend duplicate detection by message text → TECH-DEBT. `delete`/`pdf` load the whole history to find one cycle, and the lazy `require`s and repository imports stay → P5-S / P5-D |
| 2026-12-11 | P1-E slice 0 | #631 | Constraint violations reaching `errorHandler`: 500 → 409/400 with a fixed message (raw text logged only). Diff 84 lines + 1 comment. ESLint 491 → 490 (`next` → `_next`, arity kept). Arch metrics unchanged (no controller touched yet). Tests: 7 new, against real sqlite3 errors; backend unit 3,315/3,315 (a first run had 4 flaky failures that did not recur); PBT 1,087/1,091, the 4 failures all in `activityLogService.cleanup` (never loads `errorHandler`; passed in CI on #626) | code-review agent: 1 Medium fixed (stale `asInputError` comment that said database errors stay 500); verified DELETE heuristic (only `payment_method_id` FKs can block a delete; no POST route deletes payment methods), 4-arity kept, no frontend reads raw constraint text. Same stale claim corrected in the audit skill, plus a new driver-shape pattern | `activityLogService.cleanup.pbt` local timeouts → TECH-DEBT; reviewer also saw an `expenseRepository` PBT flake under load (passed alone) |
| 2026-12-11 | A0.3 (+ A0.2 re-scope) | #627 | Docs/template only: no metrics move | Self-review against the code standard: template kept to the gate steps plus evidence fields, no boilerplate prose | None |
| 2026-12-11 | A0.1 (+ A0.5) | #626 | New ratchet: 20 budgeted metrics at their measured values (`arch-budget.json`); ESLint cap 514 → 491; `no-dupe-class-members` warn → error. G1 corrected 5 plan numbers (see Baseline Metrics note). Script runs in ~0.4 s; 106/106 script tests pass; regression probe (an added `window.confirm`) fails the check with exit 1 | code-review agent: 0 issues. It confirmed identical counts with CRLF and LF line endings and with a CI checkout (no untracked files are counted). Accepted known approximations: a `ROUND(` on the line before its `SUM(` counts as unrounded; a `className` template with `${…}` before the overlay class isn't counted | Silent `catch` blocks have no metric yet → P2.4 should add one when it defines the error-state pattern |

## Phase Retros

Added at each phase exit (phase exit gate step 5).
