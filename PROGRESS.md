# PROGRESS.md — Personal AI Equity Portfolio Benchmark (Vercel + Next.js)

## Phase 1: Next.js Scaffold, Postgres Schema & Deterministic Seed Script [COMPLETE]
- [x] Initialized Next.js 15+ (App Router, TypeScript strict), Tailwind CSS, Lucide icons, Recharts, Drizzle ORM (`postgres` driver via `DATABASE_URL`), `yahoo-finance2`, Zod, and Vitest
- [x] Implemented `src/db/schema.ts` and `src/db/index.ts` containing all 6 PostgreSQL tables (`nse_symbols`, `portfolios`, `portfolio_holdings`, `daily_prices`, `portfolio_nav_history`, `sync_logs`)
- [x] Implemented `src/lib/benchmarks.ts` with all 5 verified NSE benchmark mappings (`^CRSLDX`, `^NSEI`/`NIFTYBEES.NS`, `MID150BEES.NS`, `HDFCSML250.NS`/`SMALLCAP.NS`, `^CNX200`)
- [x] Implemented `src/middleware.ts`, `src/lib/auth.ts`, `/login`, `POST /api/auth/login`, and `POST /api/auth/logout` enforcing `APP_PASSWORD` when configured
- [x] Implemented `src/db/nse-universe.ts` and `scripts/seed.ts` (`npm run db:seed`) with 120 real NSE equities + 7 benchmark symbols, 3 exact demo portfolios (`is_demo_seed = true`), and 14 months of deterministic weekday `daily_prices`

### Phase 1 Verification Output
- `npm run typecheck`: passed (`tsc --noEmit`)
- `npm run lint`: passed (`eslint .`)
- `npm test`: 3 test files, 7 tests passed (`src/lib/benchmarks.test.ts`, `src/lib/auth.test.ts`, `src/db/seed.test.ts` against in-process PGlite PostgreSQL engine)
- `npm run build`: passed (`next build` 15.5.29, compiled `/` + `/login` + `/api/auth/login` + `/api/auth/logout` + Edge Middleware)

### Phase 1 Artifacts
- `package.json`, `package-lock.json`, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `eslint.config.mjs`, `drizzle.config.ts`, `vitest.config.mts`, `.gitignore`, `PROGRESS.md`
- `src/db/schema.ts`, `src/db/index.ts`, `src/db/nse-universe.ts`, `src/db/seed.test.ts`, `scripts/seed.ts`
- `src/lib/benchmarks.ts`, `src/lib/benchmarks.test.ts`, `src/lib/auth.ts`, `src/lib/auth.test.ts`, `src/lib/utils.ts`
- `src/middleware.ts`, `src/app/globals.css`, `src/app/layout.tsx`, `src/app/page.tsx`, `src/app/login/page.tsx`, `src/app/login/login-form.tsx`, `src/app/api/auth/login/route.ts`, `src/app/api/auth/logout/route.ts`

### Next Concrete Step
- All 5 sequential phases are complete and verified. Ready for deployment to Vercel and Neon/Supabase PostgreSQL.

## Phase 2: Quantitative NAV Engine & `yahoo-finance2` EOD Sync Service [COMPLETE]
- [x] Implemented `src/lib/market-data/yahoo.ts` (`new YahooFinance()` v3 client, `chart()` module `adjclose`, incremental Postgres fetch in chunks of 15 with retry/backoff & `AbortSignal.timeout(10000)`, `sync_logs`, `verifyAndFetchLatestEod`, `importNseCsv`)
- [x] Implemented `src/lib/analytics/nav.ts` (weight validation `100.00% ± 0.01%`, pro-rata normalization, `T0` unit allocation, Base-100 NAV & benchmark series with missing-bar carry-forward, `1M`/`3M`/`6M`/`1Y`/`ITD` returns returning `null` if elapsed < horizon, Alpha, Contribution to Return, Max Drawdown)
- [x] Wrote comprehensive Vitest unit tests in `src/lib/analytics/nav.test.ts` and `src/lib/market-data/yahoo.test.ts`

### Phase 2 Verification Output
- `npm run typecheck`: passed (`tsc --noEmit`)
- `npm run lint`: passed (`eslint .`)
- `npm test`: 5 test files, 16 tests passed in 3.00s (`nav.test.ts`: 5, `yahoo.test.ts`: 4, `auth.test.ts`: 4, `benchmarks.test.ts`: 2, `seed.test.ts`: 1)

### Phase 2 Artifacts
- `src/lib/market-data/yahoo.ts`, `src/lib/market-data/yahoo.test.ts`
- `src/lib/analytics/nav.ts`, `src/lib/analytics/nav.test.ts`

## Phase 3: Web-Search-Enabled LLM Router & Next.js API Routes [COMPLETE]
- [x] Implemented `src/lib/llm/router.ts` (Google GenAI Search grounding, Anthropic web search tool, OpenRouter/OpenAI-compatible `:online`, strict Zod parsing, `<=15` word rationale limits for `>=50` stocks, malformed JSON retry, `api_grounded_csv` SHA-256 dataset hashing)
- [x] Implemented `src/lib/portfolios/validator.ts` & `src/lib/portfolios/service.ts` (`nse_symbols` + live `yahoo-finance2` validation, `rejected_symbols_json`, `out_of_universe_symbols_json`, `T0` lock, benchmark override rebasing, incremental EOD refresh)
- [x] Implemented all 8 API routes (`GET /api/portfolios`, `GET /api/portfolios/[slug]`, `DELETE /api/portfolios/[slug]`, `POST /api/portfolios/preview`, `POST /api/portfolios/lock`, `POST /api/sync/prices`, `GET /api/cron/update-nav`, `POST /api/sync/universe`) and `vercel.json` (`0 12 * * 1-5` UTC)
- [x] Added Vitest suites in `src/lib/llm/router.test.ts`, `src/lib/portfolios/validator.test.ts`, and `src/app/api/cron/update-nav/route.test.ts`

### Phase 3 Verification Output
- `npm run typecheck`: passed (`tsc --noEmit`)
- `npm run lint`: passed (`eslint .`)
- `npm test`: 8 test files, 21 tests passed (`benchmarks`, `auth`, `nav`, `yahoo`, `seed`, `router`, `validator`, `cron/update-nav`)

### Phase 3 Artifacts
- `vercel.json`, `src/lib/llm/router.ts`, `src/lib/llm/router.test.ts`
- `src/lib/portfolios/validator.ts`, `src/lib/portfolios/validator.test.ts`, `src/lib/portfolios/service.ts`
- `src/app/api/portfolios/route.ts`, `src/app/api/portfolios/[slug]/route.ts`, `src/app/api/portfolios/preview/route.ts`, `src/app/api/portfolios/lock/route.ts`, `src/app/api/sync/prices/route.ts`, `src/app/api/cron/update-nav/route.ts`, `src/app/api/cron/update-nav/route.test.ts`, `src/app/api/sync/universe/route.ts`

## Phase 4: Minimalist Swiss-Editorial Frontend [COMPLETE]
- [x] Verified `/login` minimal password screen (`src/app/login/page.tsx`, `src/app/login/login-form.tsx`)
- [x] Built `/` Main Dashboard (`src/app/page.tsx`, `src/components/dashboard-client.tsx`) with top bar, model filter pills, search, benchmark selector, Refresh Prices with last sync timestamp, Sync Universe CSV modal (`src/components/sync-universe-modal.tsx`), `+ New Portfolio`, sortable leaderboard, and lower split verbatim prompt + Base-100 dual-line Recharts chart (`src/components/nav-chart.tsx`) + compact holdings
- [x] Built `/portfolio/[slug]` Detail View (`src/app/portfolio/[slug]/page.tsx`, `src/components/portfolio-detail-client.tsx`) with verbatim prompt, metadata, audit badges, KPI strip, full NAV chart, full sortable holdings table, and Delete Portfolio
- [x] Built `/new` Workspace (`src/app/new/page.tsx`, `src/components/new-portfolio-client.tsx`, `src/lib/llm/models.ts`) with `Run via API` (Web Search toggle & multi-model side-by-side), `Manual JSON Import`, and shared Pre-Lock Validation Preview gate

### Phase 4 Verification Output
- `npm run typecheck`: passed (`tsc --noEmit`)
- `npm run lint`: passed (`eslint .`)
- `npm test`: 8 test files, 21 tests passed
- `npm run build`: passed (`next build` 15.5.29, all UI routes and API endpoints compiled cleanly)

### Phase 4 Artifacts
- `src/lib/format.ts`, `src/lib/llm/models.ts`
- `src/components/nav-chart.tsx`, `src/components/sync-universe-modal.tsx`, `src/components/dashboard-client.tsx`, `src/components/portfolio-detail-client.tsx`, `src/components/new-portfolio-client.tsx`
- `src/app/page.tsx`, `src/app/portfolio/[slug]/page.tsx`, `src/app/new/page.tsx`

## Phase 5: Verification, Build Check & Vercel Deployment Guide [COMPLETE]
- [x] Added end-to-end API route smoke tests (`src/app/api/portfolios/route.test.ts`) verifying seeded leaderboard + 100-stock detail view + benchmark override against PostgreSQL
- [x] Created `.env.example` (`DATABASE_URL`, `APP_PASSWORD`, `CRON_SECRET`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`)
- [x] Created `README.md` with step-by-step GitHub, Neon/Supabase Postgres, Vercel deployment, cron, seeding, and NSE CSV upload instructions
- [x] Verified `npm run typecheck`, `npm run lint`, `npm test` (9 test files, 23 tests passed), and `npm run build` (`next build` 15.5.29) pass cleanly with zero warnings or errors

### Phase 5 Verification Output
- `npm run typecheck`: passed (`tsc --noEmit`)
- `npm run lint`: passed (`eslint .`)
- `npm test`: 9 test files, 23 tests passed in 3.91s
- `npm run build`: passed (`next build` 15.5.29, compiled `/`, `/login`, `/new`, `/portfolio/[slug]`, 8 API routes, and `src/middleware.ts`)

### Phase 5 Artifacts
- `.env.example`, `README.md`, `src/app/api/portfolios/route.test.ts`, `PROGRESS.md`
