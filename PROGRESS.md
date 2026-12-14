# PROGRESS.md — Local AI Equity Portfolio Benchmark

## Phase 1: Project Scaffold, SQLite Schema & Universe Seeder [COMPLETE]
- [x] Created repository structure: `backend/` (Python 3.11+, FastAPI, SQLite WAL, Pydantic, Pandas, `yfinance`, `pytest`, `requirements.txt`) and `frontend/` (Vite, React, TypeScript strict, Tailwind CSS, Lucide icons, Recharts)
- [x] Implemented `backend/config.py` with `pathlib` paths and verified NSE benchmark mappings (`^CRSLDX`, `^NSEI`, `MID150BEES.NS`, `HDFCSML250.NS`, `^CNX200`, plus fallbacks)
- [x] Implemented `backend/db.py` with SQLite WAL mode (`PRAGMA journal_mode=WAL`) and all Section 5 tables (`nse_symbols`, `portfolios`, `portfolio_holdings`, `daily_prices`, `portfolio_nav_history`, `sync_logs`)
- [x] Implemented `backend/scripts/universe_data.py` & `backend/scripts/seed.py` with 120 real NSE equities + 7 benchmark proxies, 3 exact demo portfolios (`is_demo_seed = true`, `status = 'ACTIVE'`), `--fetch-live`, and `--synthetic` modes
- [x] Created Phase 1 verification tests in `backend/tests/test_phase1_schema_and_seed.py`

### Phase 1 Verification Summary
- `pytest`: 4 passed (`test_benchmark_mapping_matches_agents_spec`, `test_schema_creates_all_tables_with_wal_mode`, `test_synthetic_seed_is_deterministic_and_idempotent`, `test_fetch_live_mode_uses_yfinance_batches_and_logs_sync`)
- `npm run typecheck` (`frontend/`): passed (`tsc --noEmit -p tsconfig.app.json && tsc --noEmit -p tsconfig.node.json`)
- `npm run lint` (`frontend/`): passed (`eslint .`)
- `npm run build` (`frontend/`): passed (`tsc -b && vite build`)
- Live seed check (`python -m backend.scripts.seed --fetch-live`): seeded `120` equities, `7` benchmarks (`127` symbols total), `36,544` daily prices, and `3` demo portfolios (`0` failed tickers) in SQLite WAL mode.

### Phase 1 Artifacts
- `.gitignore`, `PROGRESS.md`
- `backend/__init__.py`, `backend/requirements.txt`, `backend/config.py`, `backend/db.py`
- `backend/scripts/__init__.py`, `backend/scripts/universe_data.py`, `backend/scripts/seed.py`
- `backend/tests/__init__.py`, `backend/tests/test_phase1_schema_and_seed.py`
- `frontend/package.json`, `frontend/tsconfig.json`, `frontend/tsconfig.app.json`, `frontend/tsconfig.node.json`, `frontend/vite.config.ts`, `frontend/eslint.config.js`, `frontend/index.html`, `frontend/src/index.css`, `frontend/src/App.tsx`, `frontend/src/main.tsx`

### Next Concrete Step
- Begin **Phase 2**: Implement `backend/services/market_data.py` (incremental `yfinance` fetcher, ticker verifier, NSE CSV importer) and `backend/services/analytics.py` (unit-based NAV accounting, horizon mapping, alpha, contribution, drawdown, `PENDING_T0_CLOSE` activation), backed by `pytest` unit tests.

## Phase 2: Quantitative NAV Engine & `yfinance` Incremental Price Worker
- [ ] Implement `backend/services/market_data.py` (incremental `yfinance` `auto_adjust=True` fetcher in chunks of 25 with retry/backoff and `sync_logs`, `verify_yf_tickers`, `import_nse_csv`)
- [ ] Implement `backend/services/analytics.py` (weight validation `100.00% ± 0.01%` & pro-rata normalization, `T0` unit allocation, Base-100 NAV & Benchmark series, forward-fill missing bars, `1M/3M/6M/1Y/ITD` returns with prior-trading-day mapping returning `None` if unreached, Alpha, Contribution to Return, Max Drawdown, `PENDING_T0_CLOSE` activation)
- [ ] Write comprehensive `pytest` unit tests in `backend/tests/`
- [ ] Verify all checks, update `PROGRESS.md`, and commit Phase 2

## Phase 3: Web-Search-Enabled LLM Router & FastAPI Endpoints
- [ ] Implement `backend/llm/router.py` (Google GenAI Search grounding, Anthropic web search tool, OpenRouter/OpenAI-compatible `:online`, Pydantic v2 JSON validation, `<=15` word rationale caps for `>=50` stocks, retry on malformed JSON, `api_grounded_csv` CSV attachment)
- [ ] Implement `backend/services/validator.py` (`rejected_symbols_json` and `out_of_universe_symbols_json` auditing + live `yfinance` price coverage check)
- [ ] Implement FastAPI routes in `backend/main.py` (`GET /api/portfolios`, `GET /api/portfolios/{slug}`, `POST /api/portfolios/preview`, `POST /api/portfolios/lock`, `POST /api/sync/prices`, `POST /api/sync/universe`, `DELETE /api/portfolios/{slug}`)
- [ ] Add FastAPI endpoint tests using `TestClient` with mocked LLM and `yfinance` fixtures
- [ ] Verify all checks, update `PROGRESS.md`, and commit Phase 3

## Phase 4: Minimalist Swiss-Editorial Frontend (`frontend/`)
- [ ] Build `/` Main Dashboard (top bar, model filter pills, search, benchmark dropdown, Refresh Prices button with timestamp, Sync Universe CSV modal, `+ New Portfolio`, sortable leaderboard, lower split prompt + Base-100 dual-line Recharts graph + compact holdings)
- [ ] Build `/portfolio/:slug` Full Detail Page (verbatim prompt, model/search & audit badges, KPI strip, full NAV chart, complete sortable holdings table with rationales)
- [ ] Build `/new` New Portfolio Workspace (`Run via API` with Web Search toggle & multi-model side-by-side, `Manual JSON Import`, shared Pre-Lock Validation Preview with weight reconciliation & `NEXT_EOD_CLOSE`/`LATEST_CLOSE_NOW` lock modes)
- [ ] Verify all checks, update `PROGRESS.md`, and commit Phase 4

## Phase 5: Integration, Windows Local Run Scripts & Verification
- [ ] Configure Vite dev proxy (`http://127.0.0.1:8000`) and optional FastAPI static serving of `frontend/dist`
- [ ] Add `.env.example`, `start.ps1`, and `README.md`
- [ ] Run `pytest`, `npm run typecheck`, `npm run lint`, and `npm run build` cleanly
- [ ] End-to-end smoke test against seeded SQLite DB, finalize `PROGRESS.md`, and create final git commit
