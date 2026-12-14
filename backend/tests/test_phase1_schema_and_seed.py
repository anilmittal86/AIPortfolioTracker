"""Phase 1 verification tests: SQLite WAL schema, config, and universe seeder."""

from __future__ import annotations

import json
from datetime import date, datetime
from pathlib import Path
from unittest.mock import patch

import pandas as pd

from backend.config import BENCHMARK_BY_UNIVERSE
from backend.db import connect, init_db
from backend.scripts.seed import seed_database
from backend.scripts.universe_data import STARTER_EQUITIES, build_benchmark_seed_specs


def test_benchmark_mapping_matches_agents_spec() -> None:
    assert BENCHMARK_BY_UNIVERSE["NIFTY 500"].yf_ticker == "^CRSLDX"
    assert BENCHMARK_BY_UNIVERSE["NIFTY 50"].yf_ticker == "^NSEI"
    assert BENCHMARK_BY_UNIVERSE["NIFTY 50"].fallback_yf_ticker == "NIFTYBEES.NS"
    assert BENCHMARK_BY_UNIVERSE["NIFTY MIDCAP 150"].yf_ticker == "MID150BEES.NS"
    assert BENCHMARK_BY_UNIVERSE["NIFTY SMALLCAP 250"].yf_ticker == "HDFCSML250.NS"
    assert (
        BENCHMARK_BY_UNIVERSE["NIFTY SMALLCAP 250"].fallback_yf_ticker
        == "SMALLCAP.NS"
    )
    assert BENCHMARK_BY_UNIVERSE["NIFTY 200"].yf_ticker == "^CNX200"


def test_schema_creates_all_tables_with_wal_mode(tmp_path: Path) -> None:
    db_file = tmp_path / "test_wal.db"
    init_db(db_file)

    conn = connect(db_file)
    try:
        journal_mode = conn.execute("PRAGMA journal_mode").fetchone()[0]
        assert str(journal_mode).lower() == "wal"

        tables = {
            row["name"]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            ).fetchall()
        }
        assert {
            "nse_symbols",
            "portfolios",
            "portfolio_holdings",
            "daily_prices",
            "portfolio_nav_history",
            "sync_logs",
        }.issubset(tables)

        portfolio_cols = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(portfolios)").fetchall()
        }
        assert {
            "id",
            "slug",
            "title",
            "prompt_text",
            "model_id",
            "model_provider",
            "web_search_enabled",
            "generation_mode",
            "target_universe",
            "benchmark_symbol",
            "status",
            "lock_mode",
            "created_at",
            "t0_trade_date",
            "initial_capital",
            "rejected_symbols_json",
            "out_of_universe_symbols_json",
            "is_demo_seed",
        }.issubset(portfolio_cols)
    finally:
        conn.close()


def test_synthetic_seed_is_deterministic_and_idempotent(tmp_path: Path) -> None:
    db_file = tmp_path / "seed_test.db"
    ref_date = date(2026, 12, 11)

    summary1 = seed_database(fetch_live=False, db_path=db_file, reference_date=ref_date)
    summary2 = seed_database(fetch_live=False, db_path=db_file, reference_date=ref_date)

    assert summary1 == summary2
    assert summary1["equities"] >= 60
    assert summary1["equities"] == len(STARTER_EQUITIES)
    assert summary1["benchmarks"] == len(build_benchmark_seed_specs())
    assert summary1["portfolios"] == 3

    conn = connect(db_file)
    try:
        portfolios = conn.execute(
            "SELECT * FROM portfolios ORDER BY created_at ASC"
        ).fetchall()
        assert len(portfolios) == 3

        by_prompt = {row["prompt_text"]: row for row in portfolios}
        p1 = by_prompt[
            "Find 20 smallcap companies which have low debt, high growth and high profits."
        ]
        p2 = by_prompt[
            "Find 100 companies out of Nifty 500 which have the highest FII buying."
        ]
        p3 = by_prompt[
            "Find 30 companies which can generate 15% return with minimal risk out of Nifty top 250 companies."
        ]

        assert p1["model_id"] == "gemini-4-neon"
        assert p1["benchmark_symbol"] == "HDFCSML250.NS"
        assert p1["is_demo_seed"] == 1
        assert p1["status"] == "ACTIVE"

        assert p2["model_id"] == "claude-fable-5-2"
        assert p2["benchmark_symbol"] == "^CRSLDX"
        assert p2["is_demo_seed"] == 1
        assert p2["status"] == "ACTIVE"

        assert p3["model_id"] == "gemini-4-neon"
        assert p3["benchmark_symbol"] == "^CNX200"
        assert p3["is_demo_seed"] == 1
        assert p3["status"] == "ACTIVE"

        for p_row, expected_count in ((p1, 20), (p2, 100), (p3, 30)):
            holdings = conn.execute(
                "SELECT * FROM portfolio_holdings WHERE portfolio_id = ?",
                (p_row["id"],),
            ).fetchall()
            assert len(holdings) == expected_count
            weight_sum = sum(float(h["weight_pct"]) for h in holdings)
            assert abs(weight_sum - 100.0) <= 0.01
            for h in holdings:
                assert h["yf_ticker"].endswith(".NS")
                assert h["entry_price"] is not None and h["entry_price"] > 0
                assert h["units"] is not None and h["units"] > 0

            nav_rows = conn.execute(
                "SELECT * FROM portfolio_nav_history WHERE portfolio_id = ? ORDER BY trade_date ASC",
                (p_row["id"],),
            ).fetchall()
            assert len(nav_rows) >= 250
            assert abs(float(nav_rows[0]["nav"]) - 100.0) <= 0.01
            assert abs(float(nav_rows[0]["benchmark_nav"]) - 100.0) <= 0.01

        # Verify no weekend dates were generated in daily_prices
        dates = [
            r["trade_date"]
            for r in conn.execute(
                "SELECT DISTINCT trade_date FROM daily_prices ORDER BY trade_date ASC"
            ).fetchall()
        ]
        assert len(dates) >= 280
        for d in dates:
            assert datetime.strptime(d, "%Y-%m-%d").weekday() < 5
    finally:
        conn.close()


def test_fetch_live_mode_uses_yfinance_batches_and_logs_sync(tmp_path: Path) -> None:
    db_file = tmp_path / "live_mock.db"
    ref_date = date(2026, 12, 11)
    idx = pd.bdate_range(end="2026-12-11", periods=300)

    def fake_download(
        tickers: list[str],
        start: str,
        end: str,
        auto_adjust: bool,
        group_by: str,
        progress: bool,
        threads: bool,
    ) -> pd.DataFrame:
        assert auto_adjust is True
        assert group_by == "ticker"
        assert progress is False
        assert len(tickers) <= 25
        cols = pd.MultiIndex.from_product([tickers, ["Close"]])
        data = {
            (t, "Close"): [100.0 + i * 0.25 for i in range(len(idx))]
            for t in tickers
        }
        return pd.DataFrame(data, index=idx, columns=cols)

    with patch("backend.scripts.seed.yf.download", side_effect=fake_download) as mock_dl:
        summary = seed_database(
            fetch_live=True, db_path=db_file, reference_date=ref_date
        )

    assert mock_dl.call_count >= 5  # 127 symbols / 25 batch size
    assert summary["failed_tickers"] == 0
    assert summary["portfolios"] == 3

    conn = connect(db_file)
    try:
        sync_row = conn.execute("SELECT * FROM sync_logs").fetchone()
        assert sync_row is not None
        assert sync_row["status"] == "SUCCESS"
        assert json.loads(sync_row["tickers_failed_json"]) == []
    finally:
        conn.close()
