"""SQLite WAL-mode database connection and schema management."""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from backend.config import get_db_path

SCHEMA_STATEMENTS: tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS nse_symbols (
        symbol TEXT PRIMARY KEY,
        yf_ticker TEXT NOT NULL UNIQUE,
        company_name TEXT NOT NULL,
        isin TEXT,
        index_membership TEXT NOT NULL,
        sector TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_nse_symbols_active ON nse_symbols (is_active)",
    "CREATE INDEX IF NOT EXISTS idx_nse_symbols_yf ON nse_symbols (yf_ticker)",
    """
    CREATE TABLE IF NOT EXISTS portfolios (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        prompt_text TEXT NOT NULL,
        model_id TEXT NOT NULL,
        model_provider TEXT NOT NULL,
        web_search_enabled INTEGER NOT NULL DEFAULT 1,
        generation_mode TEXT NOT NULL CHECK (
            generation_mode IN ('api_web_search', 'api_grounded_csv', 'manual_import')
        ),
        target_universe TEXT NOT NULL,
        benchmark_symbol TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('PENDING_T0_CLOSE', 'ACTIVE')),
        lock_mode TEXT NOT NULL CHECK (
            lock_mode IN ('NEXT_EOD_CLOSE', 'LATEST_CLOSE_NOW')
        ),
        created_at TEXT NOT NULL,
        t0_trade_date TEXT,
        initial_capital REAL NOT NULL DEFAULT 1000000.0,
        rejected_symbols_json TEXT NOT NULL DEFAULT '[]',
        out_of_universe_symbols_json TEXT NOT NULL DEFAULT '[]',
        is_demo_seed INTEGER NOT NULL DEFAULT 0
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_portfolios_model_id ON portfolios (model_id)",
    "CREATE INDEX IF NOT EXISTS idx_portfolios_status ON portfolios (status)",
    "CREATE INDEX IF NOT EXISTS idx_portfolios_benchmark ON portfolios (benchmark_symbol)",
    """
    CREATE TABLE IF NOT EXISTS portfolio_holdings (
        id TEXT PRIMARY KEY,
        portfolio_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        yf_ticker TEXT NOT NULL,
        company_name TEXT NOT NULL,
        weight_pct REAL NOT NULL,
        entry_price REAL,
        units REAL,
        rationale TEXT NOT NULL,
        UNIQUE (portfolio_id, symbol)
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_holdings_portfolio_id ON portfolio_holdings (portfolio_id)",
    "CREATE INDEX IF NOT EXISTS idx_holdings_yf_ticker ON portfolio_holdings (yf_ticker)",
    """
    CREATE TABLE IF NOT EXISTS daily_prices (
        yf_ticker TEXT NOT NULL,
        trade_date TEXT NOT NULL,
        adj_close REAL NOT NULL,
        PRIMARY KEY (yf_ticker, trade_date)
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_daily_prices_trade_date ON daily_prices (trade_date)",
    """
    CREATE TABLE IF NOT EXISTS portfolio_nav_history (
        portfolio_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
        trade_date TEXT NOT NULL,
        nav REAL NOT NULL,
        benchmark_nav REAL NOT NULL,
        PRIMARY KEY (portfolio_id, trade_date)
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_nav_history_trade_date ON portfolio_nav_history (trade_date)",
    """
    CREATE TABLE IF NOT EXISTS sync_logs (
        id TEXT PRIMARY KEY,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        tickers_requested INTEGER NOT NULL DEFAULT 0,
        tickers_failed_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL
    )
    """,
)


def connect(db_path: Path | None = None) -> sqlite3.Connection:
    """Open a SQLite connection configured with WAL mode and foreign keys."""
    resolved = db_path or get_db_path()
    resolved.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(resolved), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA synchronous=NORMAL")
    return conn


def init_db(db_path: Path | None = None) -> Path:
    """Ensure schema tables and indexes exist in SQLite."""
    resolved = db_path or get_db_path()
    conn = connect(resolved)
    try:
        with conn:
            for stmt in SCHEMA_STATEMENTS:
                conn.execute(stmt)
    finally:
        conn.close()
    return resolved


@contextmanager
def get_connection(db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    """Context manager yielding an initialized WAL SQLite connection."""
    conn = connect(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
