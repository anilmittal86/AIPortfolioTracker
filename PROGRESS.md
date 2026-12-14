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

### Next Concrete Step
- Deploy latest `main` commit on Vercel; configured provider keys will populate `/admin` model pills automatically.
