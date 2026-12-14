"""Starter NSE symbol universe and benchmark metadata for seeding."""

from __future__ import annotations

from dataclasses import dataclass

from backend.config import BENCHMARK_DEFINITIONS


@dataclass(frozen=True)
class EquitySeedSpec:
    symbol: str
    company_name: str
    tier: str  # "LARGE" | "MID" | "SMALL"
    sector: str
    base_price: float
    annual_drift: float
    annual_vol: float
    beta: float

    @property
    def yf_ticker(self) -> str:
        return f"{self.symbol}.NS"

    @property
    def index_membership(self) -> list[str]:
        if self.tier == "LARGE":
            return ["NIFTY 500", "NIFTY 50", "NIFTY 200"]
        if self.tier == "MID":
            return ["NIFTY 500", "NIFTY MIDCAP 150", "NIFTY 200"]
        return ["NIFTY 500", "NIFTY SMALLCAP 250"]


STARTER_EQUITIES: tuple[EquitySeedSpec, ...] = (
    # Tier 1: Nifty 50 / Largecap (45)
    EquitySeedSpec("RELIANCE", "Reliance Industries Ltd", "LARGE", "Energy", 1310.0, 0.13, 0.20, 1.05),
    EquitySeedSpec("TCS", "Tata Consultancy Services Ltd", "LARGE", "Information Technology", 4120.0, 0.14, 0.17, 0.82),
    EquitySeedSpec("HDFCBANK", "HDFC Bank Ltd", "LARGE", "Financial Services", 1765.0, 0.15, 0.16, 0.92),
    EquitySeedSpec("ICICIBANK", "ICICI Bank Ltd", "LARGE", "Financial Services", 1295.0, 0.18, 0.18, 1.00),
    EquitySeedSpec("BHARTIARTL", "Bharti Airtel Ltd", "LARGE", "Telecommunication", 1620.0, 0.21, 0.19, 0.88),
    EquitySeedSpec("INFY", "Infosys Ltd", "LARGE", "Information Technology", 1890.0, 0.15, 0.19, 0.85),
    EquitySeedSpec("SBIN", "State Bank of India", "LARGE", "Financial Services", 835.0, 0.16, 0.23, 1.15),
    EquitySeedSpec("ITC", "ITC Ltd", "LARGE", "FMCG", 488.0, 0.14, 0.15, 0.72),
    EquitySeedSpec("LT", "Larsen & Toubro Ltd", "LARGE", "Capital Goods", 3640.0, 0.17, 0.21, 1.08),
    EquitySeedSpec("HINDUNILVR", "Hindustan Unilever Ltd", "LARGE", "FMCG", 2540.0, 0.11, 0.15, 0.68),
    EquitySeedSpec("KOTAKBANK", "Kotak Mahindra Bank Ltd", "LARGE", "Financial Services", 1790.0, 0.13, 0.18, 0.90),
    EquitySeedSpec("AXISBANK", "Axis Bank Ltd", "LARGE", "Financial Services", 1175.0, 0.15, 0.21, 1.06),
    EquitySeedSpec("BAJFINANCE", "Bajaj Finance Ltd", "LARGE", "Financial Services", 7020.0, 0.16, 0.24, 1.18),
    EquitySeedSpec("SUNPHARMA", "Sun Pharmaceutical Industries Ltd", "LARGE", "Healthcare", 1845.0, 0.18, 0.17, 0.75),
    EquitySeedSpec("MARUTI", "Maruti Suzuki India Ltd", "LARGE", "Automobile", 11850.0, 0.14, 0.19, 0.94),
    EquitySeedSpec("TITAN", "Titan Company Ltd", "LARGE", "Consumer Durables", 3340.0, 0.16, 0.20, 0.90),
    EquitySeedSpec("ULTRACEMCO", "UltraTech Cement Ltd", "LARGE", "Construction Materials", 11240.0, 0.15, 0.19, 0.95),
    EquitySeedSpec("NTPC", "NTPC Ltd", "LARGE", "Utilities", 398.0, 0.16, 0.21, 0.88),
    EquitySeedSpec("ONGC", "Oil & Natural Gas Corporation Ltd", "LARGE", "Energy", 268.0, 0.11, 0.25, 1.04),
    EquitySeedSpec("HCLTECH", "HCL Technologies Ltd", "LARGE", "Information Technology", 1860.0, 0.17, 0.19, 0.84),
    EquitySeedSpec("WIPRO", "Wipro Ltd", "LARGE", "Information Technology", 565.0, 0.12, 0.21, 0.89),
    EquitySeedSpec("TECHM", "Tech Mahindra Ltd", "LARGE", "Information Technology", 1680.0, 0.14, 0.22, 0.92),
    EquitySeedSpec("ASIANPAINT", "Asian Paints Ltd", "LARGE", "Consumer Durables", 2790.0, 0.09, 0.17, 0.74),
    EquitySeedSpec("NESTLEIND", "Nestle India Ltd", "LARGE", "FMCG", 2320.0, 0.12, 0.15, 0.64),
    EquitySeedSpec("POWERGRID", "Power Grid Corporation of India Ltd", "LARGE", "Utilities", 325.0, 0.15, 0.19, 0.80),
    EquitySeedSpec("COALINDIA", "Coal India Ltd", "LARGE", "Metals & Mining", 442.0, 0.12, 0.23, 0.96),
    EquitySeedSpec("TATASTEEL", "Tata Steel Ltd", "LARGE", "Metals & Mining", 149.0, 0.10, 0.28, 1.25),
    EquitySeedSpec("JSWSTEEL", "JSW Steel Ltd", "LARGE", "Metals & Mining", 965.0, 0.13, 0.26, 1.20),
    EquitySeedSpec("HINDALCO", "Hindalco Industries Ltd", "LARGE", "Metals & Mining", 672.0, 0.15, 0.27, 1.18),
    EquitySeedSpec("ADANIPORTS", "Adani Ports and Special Economic Zone Ltd", "LARGE", "Services", 1345.0, 0.17, 0.26, 1.22),
    EquitySeedSpec("BAJAJFINSV", "Bajaj Finserv Ltd", "LARGE", "Financial Services", 1710.0, 0.15, 0.22, 1.12),
    EquitySeedSpec("CIPLA", "Cipla Ltd", "LARGE", "Healthcare", 1540.0, 0.16, 0.18, 0.70),
    EquitySeedSpec("DRREDDY", "Dr. Reddy's Laboratories Ltd", "LARGE", "Healthcare", 1290.0, 0.14, 0.18, 0.69),
    EquitySeedSpec("APOLLOHOSP", "Apollo Hospitals Enterprise Ltd", "LARGE", "Healthcare", 6940.0, 0.19, 0.21, 0.86),
    EquitySeedSpec("EICHERMOT", "Eicher Motors Ltd", "LARGE", "Automobile", 4910.0, 0.17, 0.20, 0.92),
    EquitySeedSpec("GRASIM", "Grasim Industries Ltd", "LARGE", "Construction Materials", 2630.0, 0.14, 0.21, 1.02),
    EquitySeedSpec("HEROMOTOCO", "Hero MotoCorp Ltd", "LARGE", "Automobile", 4840.0, 0.13, 0.21, 0.89),
    EquitySeedSpec("TRENT", "Trent Ltd", "LARGE", "Consumer Services", 6680.0, 0.25, 0.28, 1.14),
    EquitySeedSpec("BEL", "Bharat Electronics Ltd", "LARGE", "Capital Goods", 294.0, 0.22, 0.26, 1.12),
    EquitySeedSpec("TATACONSUM", "Tata Consumer Products Ltd", "LARGE", "FMCG", 985.0, 0.13, 0.18, 0.78),
    EquitySeedSpec("SBILIFE", "SBI Life Insurance Company Ltd", "LARGE", "Financial Services", 1580.0, 0.15, 0.19, 0.86),
    EquitySeedSpec("HDFCLIFE", "HDFC Life Insurance Company Ltd", "LARGE", "Financial Services", 675.0, 0.13, 0.19, 0.84),
    EquitySeedSpec("SHRIRAMFIN", "Shriram Finance Ltd", "LARGE", "Financial Services", 625.0, 0.19, 0.24, 1.14),
    EquitySeedSpec("INDIGO", "InterGlobe Aviation Ltd", "LARGE", "Services", 4410.0, 0.20, 0.26, 1.05),
    EquitySeedSpec("BPCL", "Bharat Petroleum Corporation Ltd", "LARGE", "Energy", 312.0, 0.11, 0.25, 1.02),

    # Tier 2: Nifty Next 50 / Nifty Midcap 150 (45)
    EquitySeedSpec("HAL", "Hindustan Aeronautics Ltd", "MID", "Capital Goods", 4390.0, 0.22, 0.27, 1.15),
    EquitySeedSpec("DMART", "Avenue Supermarts Ltd", "MID", "Consumer Services", 3920.0, 0.15, 0.21, 0.82),
    EquitySeedSpec("PIDILITIND", "Pidilite Industries Ltd", "MID", "Chemicals", 3080.0, 0.15, 0.17, 0.76),
    EquitySeedSpec("SIEMENS", "Siemens Ltd", "MID", "Capital Goods", 7180.0, 0.21, 0.23, 1.02),
    EquitySeedSpec("ABB", "ABB India Ltd", "MID", "Capital Goods", 7460.0, 0.20, 0.24, 1.04),
    EquitySeedSpec("DLF", "DLF Ltd", "MID", "Realty", 842.0, 0.18, 0.27, 1.24),
    EquitySeedSpec("HAVELLS", "Havells India Ltd", "MID", "Consumer Durables", 1715.0, 0.16, 0.20, 0.90),
    EquitySeedSpec("CHOLAFIN", "Cholamandalam Investment and Finance Company Ltd", "MID", "Financial Services", 1320.0, 0.19, 0.25, 1.18),
    EquitySeedSpec("TVSMOTOR", "TVS Motor Company Ltd", "MID", "Automobile", 2560.0, 0.22, 0.23, 0.96),
    EquitySeedSpec("CUMMINSIND", "Cummins India Ltd", "MID", "Capital Goods", 3420.0, 0.21, 0.23, 0.95),
    EquitySeedSpec("TORNTPHARM", "Torrent Pharmaceuticals Ltd", "MID", "Healthcare", 3310.0, 0.18, 0.18, 0.72),
    EquitySeedSpec("LUPIN", "Lupin Ltd", "MID", "Healthcare", 2140.0, 0.19, 0.23, 0.85),
    EquitySeedSpec("AUROPHARMA", "Aurobindo Pharma Ltd", "MID", "Healthcare", 1315.0, 0.15, 0.23, 0.88),
    EquitySeedSpec("DIVISLAB", "Divi's Laboratories Ltd", "MID", "Healthcare", 5890.0, 0.17, 0.21, 0.82),
    EquitySeedSpec("GODREJCP", "Godrej Consumer Products Ltd", "MID", "FMCG", 1210.0, 0.13, 0.19, 0.75),
    EquitySeedSpec("BRITANNIA", "Britannia Industries Ltd", "MID", "FMCG", 5140.0, 0.14, 0.16, 0.68),
    EquitySeedSpec("DABUR", "Dabur India Ltd", "MID", "FMCG", 535.0, 0.10, 0.17, 0.70),
    EquitySeedSpec("MARICO", "Marico Ltd", "MID", "FMCG", 635.0, 0.14, 0.17, 0.69),
    EquitySeedSpec("COLPAL", "Colgate-Palmolive India Ltd", "MID", "FMCG", 2890.0, 0.16, 0.18, 0.66),
    EquitySeedSpec("VBL", "Varun Beverages Ltd", "MID", "FMCG", 618.0, 0.21, 0.24, 0.94),
    EquitySeedSpec("IOC", "Indian Oil Corporation Ltd", "MID", "Energy", 146.0, 0.09, 0.24, 0.98),
    EquitySeedSpec("PFC", "Power Finance Corporation Ltd", "MID", "Financial Services", 472.0, 0.18, 0.29, 1.28),
    EquitySeedSpec("RECLTD", "REC Ltd", "MID", "Financial Services", 534.0, 0.17, 0.30, 1.30),
    EquitySeedSpec("POLYCAB", "Polycab India Ltd", "MID", "Capital Goods", 6780.0, 0.23, 0.26, 1.08),
    EquitySeedSpec("PERSISTENT", "Persistent Systems Ltd", "MID", "Information Technology", 5640.0, 0.25, 0.25, 1.02),
    EquitySeedSpec("COFORGE", "Coforge Ltd", "MID", "Information Technology", 7920.0, 0.24, 0.25, 1.04),
    EquitySeedSpec("MPHASIS", "Mphasis Ltd", "MID", "Information Technology", 2940.0, 0.16, 0.22, 0.94),
    EquitySeedSpec("INDHOTEL", "The Indian Hotels Company Ltd", "MID", "Consumer Services", 765.0, 0.23, 0.24, 1.02),
    EquitySeedSpec("MAXHEALTH", "Max Healthcare Institute Ltd", "MID", "Healthcare", 1020.0, 0.22, 0.23, 0.88),
    EquitySeedSpec("DIXON", "Dixon Technologies India Ltd", "MID", "Consumer Durables", 14850.0, 0.27, 0.30, 1.18),
    EquitySeedSpec("CGPOWER", "CG Power and Industrial Solutions Ltd", "MID", "Capital Goods", 735.0, 0.20, 0.28, 1.15),
    EquitySeedSpec("BHEL", "Bharat Heavy Electricals Ltd", "MID", "Capital Goods", 248.0, 0.13, 0.32, 1.32),
    EquitySeedSpec("FEDERALBNK", "The Federal Bank Ltd", "MID", "Financial Services", 204.0, 0.17, 0.22, 1.05),
    EquitySeedSpec("IDFCFIRSTB", "IDFC First Bank Ltd", "MID", "Financial Services", 68.0, 0.10, 0.26, 1.15),
    EquitySeedSpec("AUBANK", "AU Small Finance Bank Ltd", "MID", "Financial Services", 615.0, 0.12, 0.25, 1.08),
    EquitySeedSpec("ASHOKLEY", "Ashok Leyland Ltd", "MID", "Automobile", 228.0, 0.16, 0.25, 1.10),
    EquitySeedSpec("BHARATFORG", "Bharat Forge Ltd", "MID", "Automobile", 1380.0, 0.15, 0.25, 1.12),
    EquitySeedSpec("ESCORTS", "Escorts Kubota Ltd", "MID", "Automobile", 3690.0, 0.14, 0.23, 0.96),
    EquitySeedSpec("MRF", "MRF Ltd", "MID", "Automobile", 128400.0, 0.12, 0.18, 0.78),
    EquitySeedSpec("PAGEIND", "Page Industries Ltd", "MID", "Textiles", 44600.0, 0.15, 0.20, 0.80),
    EquitySeedSpec("ASTRAL", "Astral Ltd", "MID", "Capital Goods", 1840.0, 0.14, 0.22, 0.94),
    EquitySeedSpec("SUPREMEIND", "Supreme Industries Ltd", "MID", "Capital Goods", 4860.0, 0.18, 0.24, 0.98),
    EquitySeedSpec("TIINDIA", "Tube Investments of India Ltd", "MID", "Automobile", 3790.0, 0.18, 0.25, 1.04),
    EquitySeedSpec("PIIND", "PI Industries Ltd", "MID", "Chemicals", 4190.0, 0.16, 0.20, 0.82),
    EquitySeedSpec("SRF", "SRF Ltd", "MID", "Chemicals", 2340.0, 0.14, 0.22, 0.92),

    # Tier 3: Nifty Smallcap 250 (30)
    EquitySeedSpec("CDSL", "Central Depository Services India Ltd", "SMALL", "Financial Services", 1620.0, 0.28, 0.30, 1.26),
    EquitySeedSpec("MCX", "Multi Commodity Exchange of India Ltd", "SMALL", "Financial Services", 5980.0, 0.29, 0.31, 1.22),
    EquitySeedSpec("ANGELONE", "Angel One Ltd", "SMALL", "Financial Services", 2890.0, 0.24, 0.34, 1.35),
    EquitySeedSpec("IEX", "Indian Energy Exchange Ltd", "SMALL", "Financial Services", 186.0, 0.18, 0.28, 1.12),
    EquitySeedSpec("AFFLE", "Affle India Ltd", "SMALL", "Information Technology", 1640.0, 0.22, 0.27, 1.08),
    EquitySeedSpec("CYIENT", "Cyient Ltd", "SMALL", "Information Technology", 1910.0, 0.17, 0.25, 1.04),
    EquitySeedSpec("SONATSOFTW", "Sonata Software Ltd", "SMALL", "Information Technology", 645.0, 0.19, 0.28, 1.10),
    EquitySeedSpec("ZENSARTECH", "Zensar Technologies Ltd", "SMALL", "Information Technology", 765.0, 0.23, 0.27, 1.06),
    EquitySeedSpec("BSOFT", "Birlasoft Ltd", "SMALL", "Information Technology", 595.0, 0.16, 0.27, 1.08),
    EquitySeedSpec("LALPATHLAB", "Dr. Lal PathLabs Ltd", "SMALL", "Healthcare", 3040.0, 0.19, 0.22, 0.78),
    EquitySeedSpec("METROPOLIS", "Metropolis Healthcare Ltd", "SMALL", "Healthcare", 2140.0, 0.17, 0.24, 0.85),
    EquitySeedSpec("GRANULES", "Granules India Ltd", "SMALL", "Healthcare", 585.0, 0.20, 0.25, 0.88),
    EquitySeedSpec("NATCOPHARM", "Natco Pharma Ltd", "SMALL", "Healthcare", 1390.0, 0.24, 0.27, 0.92),
    EquitySeedSpec("CERA", "Cera Sanitaryware Ltd", "SMALL", "Consumer Durables", 7520.0, 0.16, 0.23, 0.88),
    EquitySeedSpec("FINPIPE", "Finolex Industries Ltd", "SMALL", "Capital Goods", 294.0, 0.17, 0.26, 1.02),
    EquitySeedSpec("CENTURYPLY", "Century Plyboards India Ltd", "SMALL", "Consumer Durables", 815.0, 0.18, 0.25, 1.00),
    EquitySeedSpec("CASTROLIND", "Castrol India Ltd", "SMALL", "Energy", 212.0, 0.15, 0.24, 0.90),
    EquitySeedSpec("CARBORUNIV", "Carborundum Universal Ltd", "SMALL", "Capital Goods", 1410.0, 0.19, 0.24, 0.96),
    EquitySeedSpec("GRINDWELL", "Grindwell Norton Ltd", "SMALL", "Capital Goods", 2240.0, 0.18, 0.22, 0.88),
    EquitySeedSpec("DATAPATTNS", "Data Patterns India Ltd", "SMALL", "Capital Goods", 2490.0, 0.26, 0.33, 1.28),
    EquitySeedSpec("KARURVYSYA", "Karur Vysya Bank Ltd", "SMALL", "Financial Services", 228.0, 0.21, 0.25, 1.04),
    EquitySeedSpec("CUB", "City Union Bank Ltd", "SMALL", "Financial Services", 174.0, 0.16, 0.24, 0.98),
    EquitySeedSpec("REDINGTON", "Redington Ltd", "SMALL", "Services", 196.0, 0.18, 0.26, 1.06),
    EquitySeedSpec("CIEINDIA", "CIE Automotive India Ltd", "SMALL", "Automobile", 515.0, 0.15, 0.24, 0.98),
    EquitySeedSpec("CRAFTSMAN", "Craftsman Automation Ltd", "SMALL", "Automobile", 5320.0, 0.21, 0.27, 1.12),
    EquitySeedSpec("CHAMBLFERT", "Chambal Fertilisers and Chemicals Ltd", "SMALL", "Chemicals", 495.0, 0.17, 0.27, 1.05),
    EquitySeedSpec("TEJASNET", "Tejas Networks Ltd", "SMALL", "Telecommunication", 1240.0, 0.20, 0.34, 1.32),
    EquitySeedSpec("HFCL", "HFCL Ltd", "SMALL", "Telecommunication", 132.0, 0.14, 0.33, 1.30),
    EquitySeedSpec("RADICO", "Radico Khaitan Ltd", "SMALL", "FMCG", 2290.0, 0.22, 0.25, 0.94),
    EquitySeedSpec("FSL", "Firstsource Solutions Ltd", "SMALL", "Services", 362.0, 0.23, 0.28, 1.10),
)


@dataclass(frozen=True)
class BenchmarkSeedSpec:
    symbol: str
    yf_ticker: str
    company_name: str
    index_membership: list[str]
    sector: str
    base_price: float
    annual_drift: float
    annual_vol: float
    beta: float


def build_benchmark_seed_specs() -> list[BenchmarkSeedSpec]:
    """Build benchmark symbol entries covering primary and fallback proxies in config.py."""
    base_params: dict[str, tuple[float, float, float, float]] = {
        "^CRSLDX": (22450.0, 0.135, 0.145, 1.00),
        "^NSEI": (24150.0, 0.125, 0.135, 0.92),
        "NIFTYBEES.NS": (268.0, 0.125, 0.135, 0.92),
        "MID150BEES.NS": (208.0, 0.150, 0.175, 1.08),
        "HDFCSML250.NS": (168.0, 0.160, 0.210, 1.22),
        "SMALLCAP.NS": (175.0, 0.160, 0.210, 1.22),
        "^CNX200": (13420.0, 0.138, 0.148, 0.98),
    }
    specs: list[BenchmarkSeedSpec] = []
    seen: set[str] = set()
    for b in BENCHMARK_DEFINITIONS:
        for ticker, suffix in (
            (b.yf_ticker, ""),
            (b.fallback_yf_ticker, " (Fallback)"),
        ):
            if not ticker or ticker in seen:
                continue
            seen.add(ticker)
            base_px, drift, vol, beta = base_params.get(
                ticker, (10000.0, 0.14, 0.16, 1.0)
            )
            specs.append(
                BenchmarkSeedSpec(
                    symbol=ticker,
                    yf_ticker=ticker,
                    company_name=f"{b.display_name}{suffix}",
                    index_membership=["BENCHMARK", b.universe],
                    sector="Benchmark",
                    base_price=base_px,
                    annual_drift=drift,
                    annual_vol=vol,
                    beta=beta,
                )
            )
    return specs
