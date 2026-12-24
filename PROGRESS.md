# PROGRESS.md — Personal AI Equity Portfolio Benchmark (Vercel + Next.js)

## Phase 1–5 Baseline & Neon Setup [COMPLETE]
- Initialized Next.js 15 (`15.5.29`), Drizzle ORM (`postgres` driver), `yahoo-finance2` v3, `APP_PASSWORD` privacy gate (`src/middleware.ts`), `vercel.json` weekday cron (`0 12 * * 1-5` UTC), and linked Neon project `morning-shape-61211281`.

## Scope Simplification & Ultra-Minimalist Refactor [COMPLETE]
- [x] Updated `AGENTS.md` (with explicit user authorization) to reflect single-benchmark Nifty 500 (`^CRSLDX`) architecture and minimalist broadsheet UI rules
- [x] Removed Recharts charts (`recharts`, `react-is`, `src/components/nav-chart.tsx`), Sync Universe CSV modal & `/api/sync/universe`, grounded CSV screener mode, multi-benchmark selector/Alpha column, and `/new` page
- [x] Simplified `src/lib/benchmarks.ts` to single benchmark `Nifty 500` (`^CRSLDX`), simplified `src/db/schema.ts` & `src/db/index.ts`, and updated `scripts/seed.ts` for `^CRSLDX`
- [x] Enhanced `src/lib/market-data/yahoo.ts` to extract `company_name` directly from `yahoo-finance2` `chart().meta` and updated `src/lib/portfolios/validator.ts` to validate `.NS` symbols directly via Yahoo Finance without static universe blocking and auto-normalize dropped weights to `100.00%`
- [x] Added Nifty 500 window metrics (`benchmark_1m`..`benchmark_1y` and `computeBenchmarkWindowReturns`) to `src/lib/analytics/nav.ts`
- [x] Built minimalist views: `/` (`src/components/dashboard-client.tsx`), `/portfolio/[slug]` (`src/components/portfolio-detail-client.tsx`), `/admin` (`src/components/admin-client.tsx`, `src/app/admin/page.tsx`), and `/login` (`src/app/login/page.tsx`)
- [x] Updated Vitest suite, pushed updated Drizzle schema to Neon (`drizzle-kit push --force`), and re-seeded Neon (`120` equities, `1` benchmark `^CRSLDX`, `36,663` daily prices, `3` demo portfolios)

### Verification Output
- `npm run typecheck`: passed (`tsc --noEmit`)
- `npm run lint`: passed (`eslint .`)
- `npm test`: 9 test files, 20 tests passed in 4.89s (`nav.test.ts`: 5, `auth.test.ts`: 4, `yahoo.test.ts`: 3, `cron/update-nav/route.test.ts`: 2, `portfolios/route.test.ts`: 2, `benchmarks.test.ts`: 1, `router.test.ts`: 1, `validator.test.ts`: 1, `seed.test.ts`: 1)
- `npm run build`: passed (`next build` 15.5.29; `/`, `/admin`, `/login`, `/portfolio/[slug]`, and 7 API routes + Middleware compiled cleanly)
- `npm run db:seed`: seeded Neon `morning-shape-61211281` (`120` equities, `^CRSLDX`, `36,663` prices, `3` demo portfolios)

## Manual JSON Import Fix on `/admin` [COMPLETE]
- [x] Added `src/lib/portfolios/manual-json.ts` + `src/lib/portfolios/manual-json.test.ts` to parse raw JSON arrays/objects (stripping optional markdown fences and trailing commas, accepting `weight_pct` `%` strings, `symbol`/`ticker`/`nse_symbol` aliases, optional `title`/`prompt_text`/`model_id`)
- [x] Updated `src/components/admin-client.tsx` so `Validate JSON` works independently of the top API `Prompt` box, provides its own optional prompt input, and displays `apiError`, `manualError`, and `lockError` in their respective sections
- [x] Relaxed `title` / `prompt_text` minimum lengths in `src/app/api/portfolios/preview/route.ts` and `src/app/api/portfolios/lock/route.ts`
- [x] `npm test`: 10 test files, 22 tests passed (after fix)

## Dynamic API-Key Model Discovery [COMPLETE]
- [x] Added `src/lib/llm/discovery.ts` + `src/lib/llm/discovery.test.ts` + `GET /api/llm/models` (`src/app/api/llm/models/route.ts`) to inspect configured provider API keys (`GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`) and dynamically list live models from only those active providers (with TTL cache and curated fallbacks)
- [x] Wired `discoverAvailableModels()` into `src/app/admin/page.tsx` and `src/components/admin-client.tsx` (with active-key display, inline `Refresh models`, and explicit `providers` map on `POST /api/portfolios/preview`)

## Performance, Diagnostics & Public Frontend Polish [COMPLETE]
- [x] Removed Google `countTokens` discovery probes; added structured per-provider `providerStatus` diagnostics, HTTP status error redaction, OpenRouter `/api/v1/key` checks, 60s LLM request timeouts, and OpenRouter `:online` fallback retries (`src/lib/llm/discovery.ts`, `src/lib/llm/models.ts`, `src/lib/llm/router.ts`)
- [x] Added `listAdminPortfolios(db)`, parallel `Promise.all` queries, preview market-data caching (`cachePreviewMarketData`), single-pass snapshot locking (`prepareLockPreviewFromSnapshot`), transactional `db.transaction` locking, and serverless `postgres` pool timeouts (`src/db/index.ts`, `src/lib/portfolios/service.ts`, `src/app/api/portfolios/preview/route.ts`, `src/app/api/portfolios/lock/route.ts`)
- [x] Enabled Tailwind v4 `@theme inline` font resolution (`src/app/globals.css`), added hairline loading/error boundaries (`src/app/loading.tsx`, `src/app/error.tsx`, `src/app/admin/loading.tsx`, `src/app/portfolio/[slug]/loading.tsx`), and non-blocking async `/admin` model discovery + empty manual JSON UX (`src/app/admin/page.tsx`, `src/components/admin-client.tsx`)
- [x] Upgraded `/` (`src/components/dashboard-client.tsx`) to 0ms client-side `useMemo` search (prompts & tickers), filtering, and deterministic `created_at` tie-broken sorting, sticky mobile `Portfolio` column, keyboard row navigation with `>150ms` indicator, upright `Nifty 500` baseline row, and aligned `Admin` divider
- [x] Upgraded `/portfolio/[slug]` (`src/components/portfolio-detail-client.tsx`) with `Prices as of` metadata, `Copy` -> `Copied` prompt button, full company-name tooltips, and holdings `<tfoot>` summary row; switched `/login` (`src/app/login/login-form.tsx`) to `window.location.assign`
- [x] `npm test`: 11 test files, 32 tests passed; `npm run typecheck`, `npm run lint`, and `npm run build` passed

## Nifty 500 Data Fix, Rename API & Fintech UI Overhaul [COMPLETE]
- [x] Added `hasBenchmarkJumpContamination`, atomic `rebackfillBenchmarkPrices`, and `forceBenchmarkRebackfill` support in `src/lib/market-data/yahoo.ts`, `src/lib/portfolios/service.ts`, and `POST /api/sync/prices` (cleaning corrupted `^CRSLDX` history without touching locked live portfolio holdings/weights/`T0`)
- [x] Added `PATCH /api/portfolios/[slug]` + `renamePortfolioBySlug` for safe title-only renaming, updated `formatModelLabel` (`src/lib/format.ts`), and suppressed duplicate prompt subtitles on `/` when `title` duplicates or prefixes `prompt_text`
- [x] Performed Mercury/Linear/Stripe visual overhaul across `src/app/globals.css`, `src/app/layout.tsx`, `src/components/app-nav.tsx`, `/` (`src/components/dashboard-client.tsx` with elevated Nifty 500 baseline card, segmented model filter, `/` search shortcut, and semantic `ITD` pills), `/portfolio/[slug]` (`src/components/portfolio-detail-client.tsx` with spread delta & weight micro-bars), `/admin` (`src/components/admin-client.tsx` with segmented AI/JSON toggle, inline `Rename`, and `Reset Nifty 500`), `/login`, and matching loading/error boundaries
- [x] Backfilled clean `^CRSLDX` 14-month Yahoo Finance history in Neon DB (`rebackfillBenchmarkPrices` + `14`-day NAV query lookback + `meta.regularMarketPrice` null-quote recovery), restoring real Nifty 500 returns (`1M +2.06%`, `3M +7.77%`, `6M +4.82%`, `1Y +2.09%`) without touching locked holdings/`T0`
- [x] `npm test`: 12 test files, 35 tests passed; `npm run typecheck`, `npm run lint`, and `npm run build` passed

## Event-Driven Data Cache, SQL Optimization & 6-Column Aligned Ledger [COMPLETE]
- [x] Added `src/lib/portfolios/cached.ts` (`getCachedPortfoliosSummary`, `getCachedPortfolioDetail`, `getCachedAdminPortfolios`, and `revalidatePortfoliosCache`) using Next.js `unstable_cache` (`tags: ['portfolios', 'portfolio:<slug>']`, `revalidate: 3600`), wired into `/`, `/portfolio/[slug]`, and `/admin` SSR + invalidated on `POST /api/portfolios/lock`, `PATCH` / `DELETE /api/portfolios/[slug]`, `POST /api/sync/prices`, and `GET /api/cron/update-nav`
- [x] Replaced full `daily_prices` history scans in `getPortfolioDetail` (`src/lib/portfolios/service.ts`) with PostgreSQL `DISTINCT ON (yf_ticker)` (`loadLatestPricesMap`), bounded `listPortfoliosSummary` `^CRSLDX` queries to `CURRENT_DATE - INTERVAL '400 days'`, and added `Server-Timing: app;dur=<ms>` headers on `GET /api/portfolios` and `GET /api/portfolios/[slug]`
- [x] Added `src/components/nav-progress.tsx` (2px `#111111` progress bar), `prefetch={true}` in `src/components/app-nav.tsx`, and `onMouseEnter`/`onFocus` row prefetching in `src/components/dashboard-client.tsx`
- [x] Redesigned `/` into a zero-horizontal-scroll 6-column `table-fixed` ledger (`Portfolio`, `1M`, `3M`, `6M`, `1Y`, `ITD`) with the pinned `Nifty 500` row aligned inside `<tbody>`, concise `formatPortfolioDisplayTitle` headings, inline metadata subline, and compact collapsible prompt card on `/portfolio/[slug]`
- [x] `npm test`: 12 test files, 36 tests passed; `npm run typecheck`, `npm run lint`, and `npm run build` passed

## Plain-English Since Inception 5-Column Layout [COMPLETE]
- [x] Updated `/` (`src/components/dashboard-client.tsx`) from 6 columns (`Portfolio | 1M | 3M | 6M | 1Y | ITD`) to a 5-column aligned ledger (`Portfolio | Since Inception | 3M | 6M | 1Y`), showing Nifty 500's shared-inception return when all visible portfolios share `t0_price_date` and `—` when inception dates vary
- [x] Updated `/portfolio/[slug]` (`src/components/portfolio-detail-client.tsx` and `src/app/portfolio/[slug]/loading.tsx`) to a 4-column card strip led by `Since Inception`, followed by `3M`, `6M`, and `1Y`

## Streaming LLM Router, 180s Timeout & Fast JSON Repair [COMPLETE]
- [x] Exported `maxDuration = 300` (Vercel Fluid Compute ceiling) on `src/app/api/portfolios/preview/route.ts`, `src/app/api/sync/prices/route.ts`, and `src/app/api/cron/update-nav/route.ts`
- [x] Upgraded `src/lib/llm/router.ts` to stream all providers internally (`generateContentStream` skipping thought parts, Anthropic `messages.stream`, OpenRouter/OpenAI `stream: true`), raised request timeout to `180_000` ms, increased output token limit to `16384`, enforced tight rationale caps (`<= 12` words for `>= 15` stocks, `<= 18` otherwise), failed fast without retrying timeouts (`LlmTimeoutError`), reported `MAX_TOKENS` truncation cleanly (`LlmTruncatedError`), and replaced full retries with a `webSearchEnabled: false` JSON-repair pass
- [x] Added structured preview latency telemetry (`modelId`, `webSearchEnabled`, `llmMs`, `yahooMs`, `totalMs`, `holdingsCount`) and `web_search_enabled` propagation in `src/app/api/portfolios/preview/route.ts`
- [x] Added quiet `Web search` checkbox toggle (`true` by default) and live elapsed-seconds progress counter (`Generating & verifying... Xs`) with double-submit prevention in `src/components/admin-client.tsx`
- [x] Added Vitest tests in `src/lib/llm/router.test.ts` and `src/lib/llm/preview-route.test.ts` (`13` test files, `42` tests passed; `npm run typecheck`, `npm run lint`, and `npm run build` passed)

## Dark Mode Support [COMPLETE]
- [x] Added Tailwind v4 `@custom-variant dark (&:where(.dark, .dark *));` and dark theme CSS tokens (`html.dark`) in `src/app/globals.css`, plus pre-paint synchronous theme initializer (`THEME_INIT_SCRIPT` reading `localStorage.theme` / `prefers-color-scheme`) in `src/app/layout.tsx`
- [x] Created `src/components/theme-toggle.tsx` (`ThemeToggle`) and mounted it in `src/components/app-nav.tsx` and `src/app/login/page.tsx` with system-theme change listener and cross-tab storage sync
- [x] Styled all views (`src/components/dashboard-client.tsx`, `src/components/portfolio-detail-client.tsx`, `src/components/admin-client.tsx`, `src/components/nav-progress.tsx`, `src/app/login/login-form.tsx`, `src/app/error.tsx`, `src/app/loading.tsx`, `src/app/admin/loading.tsx`, `src/app/portfolio/[slug]/loading.tsx`, and `returnColorClass` in `src/lib/format.ts`) for high-contrast dark mode
- [x] Added dark-mode semantic color assertions to `src/lib/format.test.ts` (`13` test files, `43` tests passed; `npm run typecheck`, `npm run lint`, and `npm run build` passed)

## 5-Day EOD Freshness Guard & Inline Ticker Replacement [COMPLETE]
- [x] Added structured `RejectionReasonCode` (`INVALID_FORMAT`, `DUPLICATE`, `STALE_OR_DELISTED`, `NOT_FOUND`, `FETCH_ERROR`) to `src/db/schema.ts`, `classifyYahooLookupError` & 5-day calendar freshness gap checks against `^CRSLDX` to `verifyAndFetchLatestEod` in `src/lib/market-data/yahoo.ts`, and `REJECTION_REASON_CODES` support to `POST /api/portfolios/lock`
- [x] Extracted pure preview helper module `src/lib/portfolios/preview-helpers.ts` (`computeStaleSurvivalWarning`, `computeMaxWeightPct`, `applyManualTickerSubstitution`, `applyAiReplacementsToPreview`) and updated `src/lib/portfolios/validator.ts` + `src/lib/portfolios/service.ts` with `requested_count`, `max_weight_pct`, `stale_warning` (`< 80%` soft survival check), `verifySingleTicker`, and `verifyReplacementCandidates`
- [x] Updated `buildSystemPrompt` in `src/lib/llm/router.ts` to inject IST `Today is YYYY-MM-DD (IST).` + strict active NSE listing instructions, and added lightweight `generateReplacementHoldingsWithLlm` (max 5 replacements excluding already-selected/rejected symbols)
- [x] Added `POST /api/portfolios/verify-ticker` and `POST /api/portfolios/replace-missing` endpoints
- [x] Upgraded `Validation Preview` in `src/components/admin-client.tsx` with the Sanity Audit Strip, `< 80%` soft survival acknowledgement checkbox, and Actionable Omitted Tickers Box (`Swap with ticker...` + `Verify & Add` and `Ask AI to Fill Missing (N)`)
- [x] Added Vitest tests across `src/lib/market-data/yahoo.test.ts`, `src/lib/portfolios/validator.test.ts`, and `src/lib/llm/router.test.ts` (`13` test files, `46` tests passed; `npm run typecheck`, `npm run lint`, and `npm run build` passed)

## Active-Listing Prompt Guardrail & Native Excel Export [COMPLETE]
- [x] Strengthened `buildActiveListingGuardrail` in `src/lib/llm/router.ts` (`buildSystemPrompt` & `generateReplacementHoldingsWithLlm`) with exact IST date and explicit instruction prohibiting delisted, suspended, merged/amalgamated, or old pre-rename tickers
- [x] Installed `exceljs`, added `'exceljs'` to `serverExternalPackages` in `next.config.ts`, and created `src/lib/portfolios/export-excel.ts` (`buildPortfolioWorkbookBuffer` & `sanitizeExcelCellString`) generating styled `Summary` + `Holdings` `.xlsx` workbooks with formula-injection neutralization, true numeric formats, frozen header + autofilter, and `SUM`/`COUNTA` footer formulas
- [x] Added `GET /api/portfolios/[slug]/export` route streaming `.xlsx` downloads from cached/DB detail lookups and wired the restrained `Export Excel` button (`handleExportExcel`) on `/portfolio/[slug]` (`src/components/portfolio-detail-client.tsx`)
- [x] Added Vitest tests in `src/lib/portfolios/export-excel.test.ts` (`14` test files, `49` tests passed; `npm run typecheck`, `npm run lint`, and `npm run build` passed)

## High Thinking, Scoped Search & 240s Deadline [COMPLETE]
- [x] Updated `buildActiveListingGuardrail` and `buildSystemPrompt` in `src/lib/llm/router.ts` to keep today's IST date + active-NSE exclusion while removing the slow per-ticker listing check and adding the 2–3 broad search limit when `webSearchEnabled` is true
- [x] Configured `buildGoogleGenerateConfig` in `src/lib/llm/router.ts` for `generateContentStream` (`ThinkingLevel.HIGH` + `includeThoughts: true` + `maxOutputTokens: 32768` + omitted `temperature` on `/^gemini-[34]/i`, dynamic `includeThoughts: true` + `32768` on `/^gemini-2\.5/i`, strict `!part.thought` filtering in `extractGoogleChunkText`, and HTTP 400 `thinkingConfig` fallback retry)
- [x] Raised `LLM_REQUEST_TIMEOUT_MS` to `240_000` ms (`httpOptions.timeout` + `AbortSignal.timeout`), separated `isUpstreamGatewayTimeoutError` / `LlmGatewayTimeoutError` (upstream `504` / `DEADLINE_EXCEEDED`) from local 240s aborts (`LlmTimeoutError`), ensured neither auto-retries, and preserved `maxDuration = 300` on preview routes
- [x] Added inline `Retry without Web Search (High Thinking)` recovery button on 504/timeout preview errors in `src/components/admin-client.tsx` and explicit key-check timeout copy in `src/lib/llm/discovery.ts`
- [x] Added Vitest tests in `src/lib/llm/router.test.ts` and `src/lib/portfolios/export-excel.test.ts` (`14` test files, `51` tests passed; `npm run typecheck`, `npm run lint`, and `npm run build` passed)

## Single-Model Selection in Admin UI [COMPLETE]
- [x] Replaced multi-select `toggleModel` in `src/components/admin-client.tsx` with single-select `selectModel` radio behavior (`role="radiogroup"`, `role="radio"`, `aria-checked`) and clamped `applyModelsPayload` to at most one selected model (`14` test files, `51` tests passed; `npm run typecheck`, `npm run lint`, and `npm run build` passed)

## Case-Insensitive Model Filter Deduplication [COMPLETE]
- [x] Deduplicated `available_models` case-insensitively in `listPortfoliosSummary` (`src/lib/portfolios/service.ts`) and defensively in `DashboardClient` (`src/components/dashboard-client.tsx`) without altering locked `T0` database rows
- [x] Added lowercase normalization and `<datalist>` existing-model suggestions to manual `model_id` import in `src/components/admin-client.tsx`
- [x] Added Vitest test in `src/lib/portfolios/validator.test.ts` (`14` test files, `52` tests passed; `npm run typecheck`, `npm run lint`, and `npm run build` passed)

## Mobile Viewport Optimization [COMPLETE]
- [x] Added `viewport` config (`width: 'device-width', initialScale: 1`, pinch-to-zoom enabled), `overflow-x-clip` shell containment, `.no-scrollbar` utility, `16px` mobile input typography (`text-base sm:text-sm` / `sm:text-xs`), and mobile `>= 40px` / `44px` tap targets across `src/app/layout.tsx`, `src/app/globals.css`, `src/components/app-nav.tsx`, `src/components/theme-toggle.tsx`, `src/app/login/login-form.tsx`, `src/app/login/page.tsx`, `src/app/error.tsx`, and loading skeletons (`src/app/loading.tsx`, `src/app/admin/loading.tsx`, `src/app/portfolio/[slug]/loading.tsx`)
- [x] Added mobile leaderboard view (`md:hidden`) in `src/components/dashboard-client.tsx` with stacked header/toolbar, horizontal scrollable model filter strip, mobile sort dropdown + direction toggle, pinned `Nifty 500` baseline card, and aligned `grid-cols-4` portfolio cards while keeping the 5-column desktop table untouched (`hidden md:block`)
- [x] Upgraded `/portfolio/[slug]` (`src/components/portfolio-detail-client.tsx`) for `< 768px` with stacked `Export Excel` button (`w-full min-h-[44px] sm:w-auto`), compact 2-column performance cards, and a mobile holdings card list (`<N> Stocks · Total Weight ...%`) while preserving the 7-column desktop table (`hidden md:block`)
- [x] Upgraded `/admin` (`src/components/admin-client.tsx`) for mobile with stacked creation mode toggle, full-width primary CTAs (`min-h-[44px]`), `16px` mobile form controls, `grid-cols-2` Sanity Audit Strip, stacked ticker swap controls, compact 2-line preview holdings list (`md:hidden`), and stacked portfolio rename/delete controls
- [x] Verified `npm run typecheck`, `npm run lint`, `npm test` (`14` test files, `52` tests passed), and `npm run build` cleanly; verified rendered routes (`/`, `/portfolio/[slug]`, `/admin`) with headless Playwright across `360px`, `390px`, `430px`, `768px`, and `1280px` in light and dark modes (zero horizontal overflow, single-row `360px` header without brand truncation, `16px` mobile fields)

## Admin Password Protection (`apb_admin_session`) [COMPLETE]
- [x] Created `src/lib/auth/admin.ts` using Web Crypto (`globalThis.crypto.subtle`) HMAC-SHA256 signing (`"apb-admin-v1:"` prefix over `ADMIN_SESSION_SECRET || ADMIN_PASSWORD`, `<base64url(payload)>.<base64url(signature)>`, 7-day TTL), constant-time SHA-256 comparison (`verifyAdminPassword`), `isAdminPasswordConfigured`, `isAdminRequestAuthenticated`, `requireAdminApiAuth` (fail-closed `503` when unconfigured, `401` when unauthorized), and `isProtectedAdminApiPath`
- [x] Added `POST /api/admin/login` (400ms failure delay, `503` fail-closed check, `HttpOnly`/`SameSite=Lax`/`Path=/`/`Secure` in prod `apb_admin_session` cookie) and `POST /api/admin/logout` (`maxAge: 0`)
- [x] Added `src/components/admin-login-gate.tsx` (`AdminLoginGate` with configuration alert when unset, `16px` mobile password input, `router.refresh()` on success), gated `src/app/admin/page.tsx` before loading DB/provider metadata, added quiet `Lock` button + `401` session expiration `router.refresh()` handling in `src/components/admin-client.tsx`
- [x] Enforced `requireAdminApiAuth` at handler entry in `/api/portfolios/preview`, `/api/portfolios/lock`, `/api/portfolios/verify-ticker`, `/api/portfolios/replace-missing`, `PATCH`/`DELETE /api/portfolios/[slug]`, `/api/sync/prices`, and `/api/llm/models`, plus Edge defense-in-depth in `src/middleware.ts`, keeping `/`, `/portfolio/[slug]`, public `GET` routes, and `GET /api/cron/update-nav` (`CRON_SECRET`) open
- [x] Documented `ADMIN_PASSWORD` and `ADMIN_SESSION_SECRET` in `.env.example`, updated `src/lib/llm/preview-route.test.ts`, and added `src/lib/auth/admin.test.ts` (`15` test files, `58` tests passed; `npm run typecheck`, `npm run lint`, and `npm run build` passed with zero warnings)

## Admin Login Reload Fix & Browser Brand Identity [COMPLETE]
- [x] Switched admin login, lock, and `401` session expiration transitions in `src/components/admin-login-gate.tsx` and `src/components/admin-client.tsx` from `router.refresh()` to clean full-document navigation (`window.location.assign('/admin')`) with `dispatchNavStart()`, eliminating stuck `"Verifying..."` state caused by RSC transition/cache races
- [x] Updated `src/app/api/admin/login/route.ts` and `src/app/api/admin/logout/route.ts` to derive cookie `secure` flag from request HTTPS/forwarded protocol headers cleanly (`Cache-Control: private, no-store`)
- [x] Created matching monochrome obsidian brand icon assets (`src/app/icon.svg`, `src/app/favicon.ico`, `src/app/apple-icon.png`, `src/app/manifest.ts`) and shared `BrandLogo` component (`src/components/brand-logo.tsx`) used in `AppNav` and `/login`, plus updated `metadata` in `src/app/layout.tsx` and exempted icon/manifest paths in `src/lib/auth.ts` + `src/middleware.ts`
- [x] Verified `npm run typecheck`, `npm run lint`, `npm test` (`15` test files, `58` tests passed), and `npm run build` cleanly with zero warnings

## Plain-English Dashboard Copy & Metadata Update [COMPLETE]
- [x] Replaced `"Forward-tracked NSE equity baskets locked at inception."` in `src/components/dashboard-client.tsx` and the old metadata/manifest descriptions in `src/app/layout.tsx` and `src/app/manifest.ts` with `"Live performance tracking for AI-generated NSE portfolios."`
- [x] Verified `npm run typecheck`, `npm run lint`, `npm test` (`15` test files, `58` tests passed), and `npm run build` cleanly with zero warnings

## Compact Dashboard Header (No Redundant H1) [COMPLETE]
- [x] Replaced the visible `<h1>Portfolios</h1>` heading in `src/components/dashboard-client.tsx` with `<h1 className="sr-only">AI Portfolio Benchmark</h1>`, rendered `"Live performance tracking for AI-generated NSE portfolios."` (`text-sm sm:text-[15px] text-zinc-600 dark:text-zinc-400`) beside the `EOD <date>` pill in a single compact row, tightened top container/section spacing, and matched the skeleton in `src/app/loading.tsx`
- [x] Verified `npm run typecheck`, `npm run lint`, `npm test` (`15` test files, `58` tests passed), and `npm run build` cleanly, plus Playwright rendered layout & visual checks at `360px`, `430px`, and `1280px` in light and dark modes (zero overflow, compact above-the-fold header)

## Remove Global Nifty 500 Row From Front Page [COMPLETE]
- [x] Removed the pinned Nifty 500 (`^CRSLDX`) baseline row from the desktop `<table>` and the pinned Nifty 500 baseline card from the mobile (`md:hidden`) list in `src/components/dashboard-client.tsx` along with unused `sharedBenchmarkSinceInception` logic, and removed the matching baseline row placeholder from `src/app/loading.tsx`
- [x] Kept `^CRSLDX` syncing, cron updates, `listPortfoliosSummary` API payload backward compatibility (`nifty500_baseline` + `latest_eod_date`), `/portfolio/[slug]` per-portfolio Nifty 500 comparison cards, and Excel export benchmark comparison intact
- [x] Verified `npm run typecheck`, `npm run lint`, `npm test` (`15` test files, `58` tests passed), and `npm run build` cleanly, plus Playwright layout & screenshot verification at `360px`, `430px`, and `1280px` in light and dark modes

## Hero Explainer Strip & Methodology Disclosure [COMPLETE]
- [x] Replaced the compact `/` header in `src/components/dashboard-client.tsx` with the visible `"Which AI models build the best stock portfolios?"` `<h1>`, EOD status pill, lead copy, compact 3-step strip (`01 Prompted`, `02 Locked`, `03 Tracked Live`), and accessible collapsible `"How this benchmark works"` disclosure (`aria-expanded`, `aria-controls`, 4 methodology & disclaimer bullets)
- [x] Updated `metadata.description` in `src/app/layout.tsx`, web manifest `description` in `src/app/manifest.ts`, and skeleton geometry in `src/app/loading.tsx`
- [x] Verified `npm run typecheck`, `npm run lint`, `npm test` (`15` test files, `58` tests passed), and `npm run build` cleanly with zero warnings, plus Playwright visual & accessibility checks across `360px`, `390px`, `768px`, and `1280px` in light and dark modes

## Moderated Public Prompt Submission Workflow [COMPLETE]
- [x] Added `prompt_submissions` table (`id`, `prompt_text`, `submitter_name`, `submitter_contact`, `status`, `ip_hash`, `created_at`) plus `(status, created_at DESC)` and `(ip_hash, created_at DESC)` indexes in `src/db/schema.ts` and `SCHEMA_DDL_STATEMENTS` (`src/db/index.ts`), and added shared DB/validation/rate-limit helpers in `src/lib/submissions/service.ts`
- [x] Added public `POST /api/submissions` (`src/app/api/submissions/route.ts`) with Zod validation (`20–1000` chars), silent honeypot (`201`), salted SHA-256 IP hashing, `3/hour` DB-backed rate limit (`429`), and `100`-row pending queue circuit breaker (`503`) without exposing `ip_hash` or `submitter_contact`
- [x] Added admin-protected `GET /api/admin/submissions` and `PATCH`/`DELETE /api/admin/submissions/[id]` routes (enforced by both `requireAdminApiAuth` and `isProtectedAdminApiPath` in `src/lib/auth/admin.ts`)
- [x] Added accessible `SuggestPromptModal` (`src/components/suggest-prompt-modal.tsx`) and hero `Suggest a Prompt` trigger on `/` (`src/components/dashboard-client.tsx`) with `16px` mobile inputs, `44px` tap targets, character counter, honeypot, and light/dark styling
- [x] Added server-loaded `Prompt Submissions` review queue card (`Pending (N)`, `Pending`/`All` toggle, `Load into Generator`, auto-mark `Used` on lock, `Mark Used`, `Dismiss`, inline-confirmed `Delete`) in `src/app/admin/page.tsx` and `src/components/admin-client.tsx`
- [x] Added `PGlite`-backed unit/integration tests in `src/lib/submissions/service.test.ts` (`16` test files, `63` tests passed; `npm run typecheck`, `npm run lint`, and `npm run build` passed with zero warnings), plus Playwright modal verification across `360px`, `390px`, `430px`, and `1280px` in light and dark modes

## Router Fixes, Fast-Fail Yahoo Validation, Cache & SSE Preview Streaming [COMPLETE]
- [x] Fixed `src/lib/llm/router.ts` and `src/lib/llm/models.ts`: expanded `detectRequestedStockCount()` for natural adjective phrasing (`"Select top 50 high momentum companies..."` -> `50`, `"at least 100 companies"` -> `100`, `"pick 30 quality smallcap stocks"` -> `30`), changed Google `includeThoughts` to `false` (preserving `ThinkingLevel.HIGH` on primary pass), tuned timeouts to `210s` primary / `35s` repair under Vercel's `300s` ceiling, passed `disableThinking: true` on repair pass, added `signal` + `onStage` hooks, reported OpenAI `webSearchEnabled: false` truthfully with notice, and replaced misleading preset fallback IDs (`gemini-2.5-pro`, `claude-sonnet-4-5-20250929`)
- [x] Hardened `src/lib/market-data/yahoo.ts` and `src/app/api/llm/models/route.ts`: fast-fail non-retryable `NOT_FOUND`/`STALE_OR_DELISTED` errors on attempt 1 (retrying only transient `FETCH_ERROR`), default `6s`/`2` retries for interactive preview validation (`10s`/`3` for sync), NSE intraday bar guard (before `15:30` IST Mon–Fri) via `isNseIntradayNow`/`getLastCompletedTradingDateIso`, structured `yahoo_sync_ticker_failed` logs, and `Cache-Control: private, no-store` on `/api/llm/models`
- [x] Added DB read-through cache in `validatePortfolioCandidate()` (`src/lib/portfolios/validator.ts`) reusing fresh settled `daily_prices` rows and skipping Yahoo lookups for cached tickers, hardened `prepareLockPreviewFromSnapshot()` (`src/lib/portfolios/service.ts`) to lock authoritative DB `adj_close` & reject stale snapshots, added duplicate-symbol `400` + `idempotency_key` + 2-minute recent-duplicate guard on `POST /api/portfolios/lock`, removed unused `^CRSLDX` series load from `listPortfoliosSummary()`, and added `withFallback` Data Cache wrappers (`src/lib/portfolios/cached.ts`) to `GET /api/portfolios` and `GET /api/portfolios/[slug]`
- [x] Added live SSE progress streaming (`stage`: `llm_generating` -> `llm_repair` -> `validating` -> `caching`, `result`, `error`) with `request.signal` cancellation and JSON fallback on `POST /api/portfolios/preview`; updated `src/app/admin/page.tsx` to discover available models in parallel when uncached; upgraded `src/components/admin-client.tsx` to clear stale previews on submit, consume SSE frames with an `AbortController` `Cancel` button + inline progress bar, send `idempotency_key` on lock, and filter submissions locally with an explicit `Refresh` button
- [x] Updated and added tests across `src/lib/llm/router.test.ts`, `src/lib/llm/preview-route.test.ts`, `src/lib/market-data/yahoo.test.ts`, `src/lib/portfolios/validator.test.ts`, `src/app/api/portfolios/route.test.ts`, `src/lib/auth/admin.test.ts`, and new `src/app/api/portfolios/lock/route.test.ts` (`17` test files, `69` tests passed; `npm run typecheck`, `npm run lint`, and `npm run build` passed with zero warnings)

### Next Concrete Step
- Push `main` to `origin/main` when ready to deploy to Vercel.
