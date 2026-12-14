"""Seed NSE symbol universe, 14-month daily prices, and 3 demo portfolios.

Usage:
    python -m backend.scripts.seed --synthetic
    python -m backend.scripts.seed --fetch-live
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
import time
import uuid
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import pandas as pd
import yfinance as yf

from backend.config import (
    INITIAL_CAPITAL,
    YFINANCE_BATCH_SIZE,
    YFINANCE_MAX_RETRIES,
    YFINANCE_RETRY_BACKOFF_SECONDS,
)
from backend.db import get_connection, init_db
from backend.scripts.universe_data import (
    STARTER_EQUITIES,
    EquitySeedSpec,
    build_benchmark_seed_specs,
)

IST = ZoneInfo("Asia/Kolkata")
FIXED_NSE_HOLIDAYS: set[str] = {
    "01-26",  # Republic Day
    "05-01",  # Maharashtra Day
    "08-15",  # Independence Day
    "10-02",  # Gandhi Jayanti
    "12-25",  # Christmas
}


def _today_ist() -> date:
    return datetime.now(IST).date()


def _is_trading_day(d: date) -> bool:
    if d.weekday() >= 5:
        return False
    return d.strftime("%m-%d") not in FIXED_NSE_HOLIDAYS


def _trading_calendar(start: date, end: date) -> list[str]:
    days: list[str] = []
    cur = start
    while cur <= end:
        if _is_trading_day(cur):
            days.append(cur.isoformat())
        cur += timedelta(days=1)
    return days


def _deterministic_seed(label: str) -> int:
    digest = hashlib.sha256(label.encode("utf-8")).digest()
    return int.from_bytes(digest[:8], "big")


def generate_synthetic_prices(
    reference_date: date,
) -> tuple[list[str], dict[str, dict[str, float]]]:
    """Generate deterministic 14-month weekday adjusted close prices for all symbols."""
    start_date = reference_date - timedelta(days=430)
    trading_days = _trading_calendar(start_date, reference_date)

    benchmarks = build_benchmark_seed_specs()
    all_sectors = sorted({e.sector for e in STARTER_EQUITIES} | {"Benchmark"})

    mkt_rng = random.Random(_deterministic_seed("NSE_MARKET_FACTOR_V1"))
    sm_rng = random.Random(_deterministic_seed("NSE_SMALLCAP_FACTOR_V1"))
    sector_rngs = {
        sec: random.Random(_deterministic_seed(f"SECTOR_{sec}"))
        for sec in all_sectors
    }

    mkt_returns: list[float] = []
    sm_returns: list[float] = []
    sector_returns: dict[str, list[float]] = {sec: [] for sec in all_sectors}

    dt = 1.0 / 252.0
    sqrt_dt = math.sqrt(dt)
    n_days = len(trading_days)

    for i in range(n_days):
        regime = math.sin((i / max(n_days, 1)) * math.pi * 3.2) * 0.00045
        mkt_returns.append(0.00048 + regime + 0.0085 * mkt_rng.gauss(0.0, 1.0))
        sm_returns.append(0.00018 + 0.0055 * sm_rng.gauss(0.0, 1.0))
        for sec, rng in sector_rngs.items():
            sector_returns[sec].append(0.0045 * rng.gauss(0.0, 1.0))

    price_matrix: dict[str, dict[str, float]] = {}

    for b in benchmarks:
        rng = random.Random(_deterministic_seed(f"BENCH_{b.yf_ticker}"))
        px = b.base_price
        series: dict[str, float] = {}
        for i, day in enumerate(trading_days):
            if i == 0:
                series[day] = round(px, 2)
                continue
            size_comp = (
                sm_returns[i]
                if "SMALLCAP" in b.yf_ticker
                else (0.25 * sm_returns[i] if "MID150" in b.yf_ticker else 0.0)
            )
            ret = b.beta * mkt_returns[i] + size_comp + 0.0018 * rng.gauss(0.0, 1.0)
            px = max(50.0, px * math.exp(ret))
            series[day] = round(px, 2)
        price_matrix[b.yf_ticker] = series

    for eq in STARTER_EQUITIES:
        rng = random.Random(_deterministic_seed(f"STOCK_{eq.yf_ticker}"))
        px = eq.base_price
        series = {}
        for i, day in enumerate(trading_days):
            if i == 0:
                series[day] = round(px, 2)
                continue
            alpha_daily = (eq.annual_drift - 0.135) * dt
            size_ret = (
                0.85 * sm_returns[i]
                if eq.tier == "SMALL"
                else (0.35 * sm_returns[i] if eq.tier == "MID" else 0.0)
            )
            idio = eq.annual_vol * 0.68 * sqrt_dt * rng.gauss(0.0, 1.0)
            raw_ret = (
                alpha_daily
                + eq.beta * mkt_returns[i]
                + size_ret
                + 0.55 * sector_returns[eq.sector][i]
                + idio
            )
            clamped = max(-0.09, min(0.09, raw_ret))
            px = max(5.0, px * math.exp(clamped))
            series[day] = round(px, 2)
        price_matrix[eq.yf_ticker] = series

    return trading_days, price_matrix


def fetch_live_yfinance_prices(
    tickers: list[str],
    reference_date: date,
) -> tuple[dict[str, dict[str, float]], list[str]]:
    """Fetch 14 months of auto_adjust=True closing prices in batches of 25."""
    start_date = (reference_date - timedelta(days=430)).isoformat()
    end_date = (reference_date + timedelta(days=1)).isoformat()

    price_matrix: dict[str, dict[str, float]] = {}
    failed: list[str] = []

    for idx in range(0, len(tickers), YFINANCE_BATCH_SIZE):
        batch = tickers[idx : idx + YFINANCE_BATCH_SIZE]
        df: pd.DataFrame | None = None
        last_exc: Exception | None = None

        for attempt in range(1, YFINANCE_MAX_RETRIES + 1):
            try:
                df = yf.download(
                    tickers=batch,
                    start=start_date,
                    end=end_date,
                    auto_adjust=True,
                    group_by="ticker",
                    progress=False,
                    threads=True,
                )
                if df is not None and not df.empty:
                    break
            except Exception as exc:  # pragma: no cover - network path
                last_exc = exc
            if attempt < YFINANCE_MAX_RETRIES:
                time.sleep(YFINANCE_RETRY_BACKOFF_SECONDS * attempt)

        if df is None or df.empty:
            failed.extend(batch)
            if last_exc:
                print(f"Batch failed ({batch[:3]}...): {last_exc}")
            continue

        if len(batch) == 1:
            ticker = batch[0]
            close_series = (
                df[ticker]["Close"]
                if isinstance(df.columns, pd.MultiIndex) and ticker in df.columns
                else df.get("Close")
            )
            if close_series is None or close_series.dropna().empty:
                failed.append(ticker)
            else:
                price_matrix[ticker] = {
                    pd.Timestamp(ts).strftime("%Y-%m-%d"): round(float(val), 4)
                    for ts, val in close_series.dropna().items()
                }
        else:
            for ticker in batch:
                try:
                    if isinstance(df.columns, pd.MultiIndex) and ticker in df.columns.get_level_values(0):
                        close_series = df[ticker]["Close"].dropna()
                    else:
                        close_series = pd.Series(dtype=float)
                except Exception:
                    close_series = pd.Series(dtype=float)

                if close_series.empty:
                    failed.append(ticker)
                else:
                    price_matrix[ticker] = {
                        pd.Timestamp(ts).strftime("%Y-%m-%d"): round(float(val), 4)
                        for ts, val in close_series.items()
                    }

    return price_matrix, failed


@dataclass(frozen=True)
class DemoPortfolioSpec:
    id: str
    slug: str
    title: str
    prompt_text: str
    model_id: str
    model_provider: str
    web_search_enabled: bool
    generation_mode: str
    target_universe: str
    benchmark_symbol: str
    days_ago_target: int
    holdings: list[tuple[str, float, str]]


def _build_demo_specs() -> list[DemoPortfolioSpec]:
    equity_by_symbol: dict[str, EquitySeedSpec] = {
        e.symbol: e for e in STARTER_EQUITIES
    }

    smallcap_20: list[tuple[str, float, str]] = [
        ("CDSL", 6.5, "Debt-free monopoly depository benefiting from sustained retail demat expansion."),
        ("MCX", 6.5, "Net-cash commodity exchange scaling operating leverage from options turnover."),
        ("ANGELONE", 6.5, "Asset-light digital brokerage compounding active client base and ROE."),
        ("IEX", 6.5, "Zero-debt power exchange sustaining high EBITDA margins and liquidity."),
        ("DATAPATTNS", 6.5, "Cash-rich defense electronics firm executing indigenous radar order book."),
        ("CYIENT", 5.5, "Net-cash ER&D specialist expanding aerospace and connectivity engineering margins."),
        ("AFFLE", 5.5, "Debt-free ad-tech platform growing CPCU conversions across mobile ecosystems."),
        ("GRANULES", 5.5, "Low-leverage integrated pharma manufacturer compounding US formulation market share."),
        ("NATCOPHARM", 5.5, "Net-cash specialty generics exporter with high oncology cash generation."),
        ("LALPATHLAB", 5.5, "Debt-free diagnostics leader expanding tier-2 volumes and operating margins."),
        ("METROPOLIS", 4.0, "Asset-light pathology network lifting specialty test mix and cash conversion."),
        ("SONATSOFTW", 4.0, "Low-debt digital engineering firm scaling Microsoft cloud modernization deals."),
        ("ZENSARTECH", 4.0, "Net-cash IT firm driving margin expansion via disciplined delivery mix."),
        ("BSOFT", 4.0, "Zero-debt enterprise ERP specialist delivering resilient free cash flows."),
        ("CERA", 4.0, "Debt-free sanitaryware brand capturing premium housing replacement demand."),
        ("FINPIPE", 4.0, "Net-cash PVC pipe maker compounding agri and plumbing margin spreads."),
        ("CENTURYPLY", 4.0, "Low-leverage wood panel leader scaling MDF capacity with strong ROCE."),
        ("CASTROLIND", 4.0, "Zero-debt lubricant franchise sustaining high ROE and cash payouts."),
        ("CARBORUNIV", 4.0, "Conservative balance sheet industrial abrasives exporter with steady growth."),
        ("GRINDWELL", 4.0, "Debt-free precision abrasives leader compounding performance plastics revenue."),
    ]

    # Full 100 Nifty 500 companies from starter universe (weights sum to 100.00%)
    first_100 = STARTER_EQUITIES[:100]
    nifty500_fii_100: list[tuple[str, float, str]] = []
    for idx, eq in enumerate(first_100):
        weight = 1.40 if idx < 20 else (1.10 if idx < 50 else 0.78)
        nifty500_fii_100.append(
            (
                eq.symbol,
                weight,
                f"Sustained FII stake accumulation backed by {eq.sector.lower()} earnings visibility.",
            )
        )

    low_risk_30_symbols: list[tuple[str, str]] = [
        ("TCS", "Cash-generative IT bellwether offering resilient margins and low earnings beta."),
        ("INFY", "Strong free cash payout and diversified enterprise cloud backlog limit downside."),
        ("HCLTECH", "Recurring software and IMS contracts anchor steady mid-teens compounding."),
        ("HDFCBANK", "Dominant deposit franchise normalizing return ratios with low credit cost."),
        ("ICICIBANK", "Consistent ROA execution backed by granular retail underwriting discipline."),
        ("KOTAKBANK", "High capital adequacy and conservative underwriting cushion cyclical swings."),
        ("ITC", "Defensive FMCG core driving predictable dividend and earnings compounding."),
        ("HINDUNILVR", "Category-leading staples portfolio offering low volatility and high ROCE."),
        ("NESTLEIND", "Pricing-power packaged food leader delivering superior capital efficiency."),
        ("BRITANNIA", "Distribution moat in biscuits and snacks sustains steady margin growth."),
        ("COLPAL", "Debt-free oral care franchise generating resilient cash flow and margins."),
        ("MARICO", "Core hair oil stability paired with expanding high-margin foods portfolio."),
        ("DABUR", "Rural recovery and healthcare moat underpin defensive volume compounding."),
        ("PIDILITIND", "Near-monopoly adhesive pricing power protects gross margins across cycles."),
        ("ASIANPAINT", "Scale distribution moat in coatings sustains steady cash generation."),
        ("TITAN", "Formalization tailwinds in organized jewelry drive durable 15% compounding."),
        ("SUNPHARMA", "Specialty dermatology portfolio dampens domestic regulatory volatility."),
        ("CIPLA", "Respiratory inhaler franchise and India branded base provide steady growth."),
        ("DRREDDY", "Diversified specialty pipeline paired with net-cash balance sheet."),
        ("TORNTPHARM", "High-margin chronic domestic therapy mix delivers predictable cash flows."),
        ("DIVISLAB", "Backward-integrated API moat supports high EBITDA margin stability."),
        ("BHARTIARTL", "Tariff repair and deleveraging accelerate free cash flow visibility."),
        ("POWERGRID", "Regulated transmission ROE model delivers bond-like earnings stability."),
        ("NTPC", "Regulated generation base plus renewables expansion secures cash flows."),
        ("LT", "Diversified domestic and global infra order book provides visibility."),
        ("SIEMENS", "Grid automation capex cycle supports high-ROCE industrial compounding."),
        ("ABB", "Electrification demand sustains debt-free industrial earnings growth."),
        ("CUMMINSIND", "Data-center backup power demand drives high-margin export growth."),
        ("ULTRACEMCO", "Pan-India cement leadership captures infra demand with strong balance sheet."),
        ("DMART", "Everyday low-cost retail model compounds store productivity conservatively."),
    ]
    nifty250_low_risk_30: list[tuple[str, float, str]] = [
        (
            sym,
            4.50 if idx < 10 else (3.25 if idx < 20 else 2.25),
            rationale,
        )
        for idx, (sym, rationale) in enumerate(low_risk_30_symbols)
    ]

    for sym, _, _ in smallcap_20 + nifty500_fii_100 + nifty250_low_risk_30:
        if sym not in equity_by_symbol:
            raise ValueError(f"Unknown demo symbol {sym}")

    return [
        DemoPortfolioSpec(
            id="11111111-1111-4111-8111-111111111101",
            slug="smallcap-quality-20-gemini-4-neon",
            title="Smallcap Low-Debt High-Growth 20",
            prompt_text="Find 20 smallcap companies which have low debt, high growth and high profits.",
            model_id="gemini-4-neon",
            model_provider="google",
            web_search_enabled=True,
            generation_mode="api_web_search",
            target_universe="NIFTY SMALLCAP 250",
            benchmark_symbol="HDFCSML250.NS",
            days_ago_target=385,
            holdings=smallcap_20,
        ),
        DemoPortfolioSpec(
            id="22222222-2222-4222-8222-222222222202",
            slug="nifty500-fii-buying-100-claude-fable-5-2",
            title="Nifty 500 Highest FII Buying 100",
            prompt_text="Find 100 companies out of Nifty 500 which have the highest FII buying.",
            model_id="claude-fable-5-2",
            model_provider="anthropic",
            web_search_enabled=True,
            generation_mode="api_web_search",
            target_universe="NIFTY 500",
            benchmark_symbol="^CRSLDX",
            days_ago_target=395,
            holdings=nifty500_fii_100,
        ),
        DemoPortfolioSpec(
            id="33333333-3333-4333-8333-333333333303",
            slug="nifty250-low-risk-15pct-gemini-4-neon",
            title="Nifty Top 250 Low-Risk 15% Return 30",
            prompt_text="Find 30 companies which can generate 15% return with minimal risk out of Nifty top 250 companies.",
            model_id="gemini-4-neon",
            model_provider="google",
            web_search_enabled=True,
            generation_mode="api_web_search",
            target_universe="NIFTY 200",
            benchmark_symbol="^CNX200",
            days_ago_target=380,
            holdings=nifty250_low_risk_30,
        ),
    ]


def _nearest_on_or_after(sorted_dates: list[str], target_date: str) -> str:
    for d in sorted_dates:
        if d >= target_date:
            return d
    return sorted_dates[-1]


def seed_database(
    *,
    fetch_live: bool = False,
    db_path: Path | None = None,
    reference_date: date | None = None,
) -> dict[str, int]:
    """Initialize SQLite schema, seed NSE universe, 14m daily prices, and 3 demo portfolios."""
    resolved_db = init_db(db_path)
    ref_date = reference_date or _today_ist()

    equity_by_symbol: dict[str, EquitySeedSpec] = {
        e.symbol: e for e in STARTER_EQUITIES
    }
    benchmarks = build_benchmark_seed_specs()
    all_yf_tickers = [e.yf_ticker for e in STARTER_EQUITIES] + [
        b.yf_ticker for b in benchmarks
    ]

    started_at = datetime.now(timezone.utc).isoformat()
    failed_tickers: list[str] = []

    if fetch_live:
        price_matrix, failed_tickers = fetch_live_yfinance_prices(
            all_yf_tickers, ref_date
        )
        all_dates_set: set[str] = set()
        for series in price_matrix.values():
            all_dates_set.update(series.keys())
        trading_days = sorted(all_dates_set)
        if not trading_days:
            raise RuntimeError("Live yfinance fetch returned zero trading dates.")
    else:
        trading_days, price_matrix = generate_synthetic_prices(ref_date)

    finished_at = datetime.now(timezone.utc).isoformat()
    specs = _build_demo_specs()

    with get_connection(resolved_db) as conn:
        # Clear previous demo seed records for deterministic idempotency
        conn.execute("DELETE FROM portfolios WHERE is_demo_seed = 1")
        conn.execute("DELETE FROM daily_prices")

        for eq in STARTER_EQUITIES:
            conn.execute(
                """
                INSERT INTO nse_symbols (
                    symbol, yf_ticker, company_name, isin, index_membership, sector, is_active
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(symbol) DO UPDATE SET
                    yf_ticker = excluded.yf_ticker,
                    company_name = excluded.company_name,
                    index_membership = excluded.index_membership,
                    sector = excluded.sector,
                    is_active = excluded.is_active
                """,
                (
                    eq.symbol,
                    eq.yf_ticker,
                    eq.company_name,
                    None,
                    json.dumps(eq.index_membership),
                    eq.sector,
                    1,
                ),
            )

        for b in benchmarks:
            conn.execute(
                """
                INSERT INTO nse_symbols (
                    symbol, yf_ticker, company_name, isin, index_membership, sector, is_active
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(symbol) DO UPDATE SET
                    yf_ticker = excluded.yf_ticker,
                    company_name = excluded.company_name,
                    index_membership = excluded.index_membership,
                    sector = excluded.sector,
                    is_active = excluded.is_active
                """,
                (
                    b.symbol,
                    b.yf_ticker,
                    b.company_name,
                    None,
                    json.dumps(b.index_membership),
                    b.sector,
                    1,
                ),
            )

        price_rows: list[tuple[str, str, float]] = []
        for yf_ticker, series in price_matrix.items():
            for trade_date, adj_close in series.items():
                price_rows.append((yf_ticker, trade_date, adj_close))

        conn.executemany(
            """
            INSERT OR REPLACE INTO daily_prices (yf_ticker, trade_date, adj_close)
            VALUES (?, ?, ?)
            """,
            price_rows,
        )

        sync_id = str(uuid.uuid4())
        conn.execute(
            """
            INSERT INTO sync_logs (
                id, started_at, finished_at, tickers_requested, tickers_failed_json, status
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                sync_id,
                started_at,
                finished_at,
                len(all_yf_tickers),
                json.dumps(failed_tickers),
                "SUCCESS" if not failed_tickers else "PARTIAL",
            ),
        )

        for spec in specs:
            weight_sum = sum(w for _, w, _ in spec.holdings)
            if abs(weight_sum - 100.0) > 0.01:
                raise ValueError(
                    f"Demo portfolio {spec.slug} weight sum {weight_sum:.4f} != 100.00"
                )

            bench_series = price_matrix.get(spec.benchmark_symbol, {})
            if not bench_series:
                raise RuntimeError(
                    f"Missing price series for benchmark {spec.benchmark_symbol}"
                )

            bench_dates = sorted(bench_series.keys())
            min_common_dates = [bench_dates[0]]
            for sym, _, _ in spec.holdings:
                eq_series = price_matrix.get(equity_by_symbol[sym].yf_ticker, {})
                if eq_series:
                    min_common_dates.append(min(eq_series.keys()))
            earliest_common = max(min_common_dates)
            target_t0 = max(
                (ref_date - timedelta(days=spec.days_ago_target)).isoformat(),
                earliest_common,
            )
            t0_trade_date = _nearest_on_or_after(bench_dates, target_t0)

            conn.execute(
                """
                INSERT INTO portfolios (
                    id, slug, title, prompt_text, model_id, model_provider,
                    web_search_enabled, generation_mode, target_universe,
                    benchmark_symbol, status, lock_mode, created_at, t0_trade_date,
                    initial_capital, rejected_symbols_json, out_of_universe_symbols_json,
                    is_demo_seed
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    spec.id,
                    spec.slug,
                    spec.title,
                    spec.prompt_text,
                    spec.model_id,
                    spec.model_provider,
                    1 if spec.web_search_enabled else 0,
                    spec.generation_mode,
                    spec.target_universe,
                    spec.benchmark_symbol,
                    "ACTIVE",
                    "LATEST_CLOSE_NOW",
                    f"{t0_trade_date}T10:00:00+00:00",
                    t0_trade_date,
                    INITIAL_CAPITAL,
                    "[]",
                    "[]",
                    1,
                ),
            )

            allocated: list[tuple[str, float, float]] = []
            holding_rows: list[tuple[str, str, str, str, str, float, float, float, str]] = []

            for sym, weight_pct, rationale in spec.holdings:
                eq = equity_by_symbol[sym]
                sym_series = price_matrix.get(eq.yf_ticker, {})
                sym_dates = sorted(d for d in sym_series.keys() if d <= t0_trade_date)
                if not sym_dates:
                    raise RuntimeError(
                        f"Missing T0 entry price for {eq.yf_ticker} on or before {t0_trade_date}"
                    )
                entry_price = sym_series[sym_dates[-1]]
                units = round(
                    (INITIAL_CAPITAL * (weight_pct / 100.0)) / entry_price, 6
                )
                allocated.append((eq.yf_ticker, units, entry_price))
                holding_rows.append(
                    (
                        str(uuid.uuid4()),
                        spec.id,
                        eq.symbol,
                        eq.yf_ticker,
                        eq.company_name,
                        weight_pct,
                        entry_price,
                        units,
                        rationale,
                    )
                )

            conn.executemany(
                """
                INSERT INTO portfolio_holdings (
                    id, portfolio_id, symbol, yf_ticker, company_name,
                    weight_pct, entry_price, units, rationale
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                holding_rows,
            )

            bench_t0 = bench_series[t0_trade_date]
            last_known: dict[str, float] = {
                yf_t: entry_px for yf_t, _, entry_px in allocated
            }
            nav_rows: list[tuple[str, str, float, float]] = []

            for day in trading_days:
                if day < t0_trade_date or day not in bench_series:
                    continue
                total_value = 0.0
                for yf_t, units, _ in allocated:
                    sym_px = price_matrix.get(yf_t, {}).get(day)
                    if sym_px is not None:
                        last_known[yf_t] = sym_px
                    total_value += units * last_known[yf_t]
                nav_rebased = round((total_value / INITIAL_CAPITAL) * 100.0, 4)
                bench_rebased = round((bench_series[day] / bench_t0) * 100.0, 4)
                nav_rows.append((spec.id, day, nav_rebased, bench_rebased))

            conn.executemany(
                """
                INSERT INTO portfolio_nav_history (
                    portfolio_id, trade_date, nav, benchmark_nav
                ) VALUES (?, ?, ?, ?)
                """,
                nav_rows,
            )

    return {
        "symbols": len(STARTER_EQUITIES) + len(benchmarks),
        "equities": len(STARTER_EQUITIES),
        "benchmarks": len(benchmarks),
        "prices": len(price_rows),
        "portfolios": len(specs),
        "failed_tickers": len(failed_tickers),
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Seed NSE symbol master, daily prices, and demo portfolios."
    )
    mode_group = parser.add_mutually_exclusive_group()
    mode_group.add_argument(
        "--fetch-live",
        action="store_true",
        help="Fetch 14 months of real adjusted closing prices from yfinance.",
    )
    mode_group.add_argument(
        "--synthetic",
        action="store_true",
        help="Generate deterministic offline 14-month prices without network calls (default).",
    )
    args = parser.parse_args()

    summary = seed_database(fetch_live=bool(args.fetch_live))
    mode_label = "live yfinance" if args.fetch_live else "synthetic deterministic"
    print(
        f"Seed completed ({mode_label}): {summary['equities']} equities, "
        f"{summary['benchmarks']} benchmarks, {summary['prices']} daily prices, "
        f"{summary['portfolios']} demo portfolios (failed tickers: {summary['failed_tickers']})."
    )


if __name__ == "__main__":
    main()
