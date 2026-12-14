import { BENCHMARK_DEFINITIONS } from '@/lib/benchmarks';

export interface EquityUniverseSpec {
  symbol: string;
  yf_ticker: string;
  company_name: string;
  tier: 'LARGE' | 'MID' | 'SMALL';
  index_membership: string[];
  sector: string;
  base_price: number;
  annual_drift: number;
  annual_vol: number;
  beta: number;
}

export interface BenchmarkUniverseSpec {
  symbol: string;
  yf_ticker: string;
  company_name: string;
  index_membership: string[];
  sector: string;
  base_price: number;
  annual_drift: number;
  annual_vol: number;
  beta: number;
}

interface RawEquityItem {
  symbol: string;
  company_name: string;
  tier: 'LARGE' | 'MID' | 'SMALL';
  sector: string;
  base_price: number;
  annual_drift: number;
  annual_vol: number;
  beta: number;
}

const RAW_EQUITIES: readonly RawEquityItem[] = [
  // Tier 1: Nifty 50 / Largecap (45)
  { symbol: 'RELIANCE', company_name: 'Reliance Industries Ltd', tier: 'LARGE', sector: 'Energy', base_price: 1310, annual_drift: 0.13, annual_vol: 0.2, beta: 1.05 },
  { symbol: 'TCS', company_name: 'Tata Consultancy Services Ltd', tier: 'LARGE', sector: 'Information Technology', base_price: 4120, annual_drift: 0.14, annual_vol: 0.17, beta: 0.82 },
  { symbol: 'HDFCBANK', company_name: 'HDFC Bank Ltd', tier: 'LARGE', sector: 'Financial Services', base_price: 1765, annual_drift: 0.15, annual_vol: 0.16, beta: 0.92 },
  { symbol: 'ICICIBANK', company_name: 'ICICI Bank Ltd', tier: 'LARGE', sector: 'Financial Services', base_price: 1295, annual_drift: 0.18, annual_vol: 0.18, beta: 1.0 },
  { symbol: 'BHARTIARTL', company_name: 'Bharti Airtel Ltd', tier: 'LARGE', sector: 'Telecommunication', base_price: 1620, annual_drift: 0.21, annual_vol: 0.19, beta: 0.88 },
  { symbol: 'INFY', company_name: 'Infosys Ltd', tier: 'LARGE', sector: 'Information Technology', base_price: 1890, annual_drift: 0.15, annual_vol: 0.19, beta: 0.85 },
  { symbol: 'SBIN', company_name: 'State Bank of India', tier: 'LARGE', sector: 'Financial Services', base_price: 835, annual_drift: 0.16, annual_vol: 0.23, beta: 1.15 },
  { symbol: 'ITC', company_name: 'ITC Ltd', tier: 'LARGE', sector: 'FMCG', base_price: 488, annual_drift: 0.14, annual_vol: 0.15, beta: 0.72 },
  { symbol: 'LT', company_name: 'Larsen & Toubro Ltd', tier: 'LARGE', sector: 'Capital Goods', base_price: 3640, annual_drift: 0.17, annual_vol: 0.21, beta: 1.08 },
  { symbol: 'HINDUNILVR', company_name: 'Hindustan Unilever Ltd', tier: 'LARGE', sector: 'FMCG', base_price: 2540, annual_drift: 0.11, annual_vol: 0.15, beta: 0.68 },
  { symbol: 'KOTAKBANK', company_name: 'Kotak Mahindra Bank Ltd', tier: 'LARGE', sector: 'Financial Services', base_price: 1790, annual_drift: 0.13, annual_vol: 0.18, beta: 0.9 },
  { symbol: 'AXISBANK', company_name: 'Axis Bank Ltd', tier: 'LARGE', sector: 'Financial Services', base_price: 1175, annual_drift: 0.15, annual_vol: 0.21, beta: 1.06 },
  { symbol: 'BAJFINANCE', company_name: 'Bajaj Finance Ltd', tier: 'LARGE', sector: 'Financial Services', base_price: 7020, annual_drift: 0.16, annual_vol: 0.24, beta: 1.18 },
  { symbol: 'SUNPHARMA', company_name: 'Sun Pharmaceutical Industries Ltd', tier: 'LARGE', sector: 'Healthcare', base_price: 1845, annual_drift: 0.18, annual_vol: 0.17, beta: 0.75 },
  { symbol: 'MARUTI', company_name: 'Maruti Suzuki India Ltd', tier: 'LARGE', sector: 'Automobile', base_price: 11850, annual_drift: 0.14, annual_vol: 0.19, beta: 0.94 },
  { symbol: 'TITAN', company_name: 'Titan Company Ltd', tier: 'LARGE', sector: 'Consumer Durables', base_price: 3340, annual_drift: 0.16, annual_vol: 0.2, beta: 0.9 },
  { symbol: 'ULTRACEMCO', company_name: 'UltraTech Cement Ltd', tier: 'LARGE', sector: 'Construction Materials', base_price: 11240, annual_drift: 0.15, annual_vol: 0.19, beta: 0.95 },
  { symbol: 'NTPC', company_name: 'NTPC Ltd', tier: 'LARGE', sector: 'Utilities', base_price: 398, annual_drift: 0.16, annual_vol: 0.21, beta: 0.88 },
  { symbol: 'ONGC', company_name: 'Oil & Natural Gas Corporation Ltd', tier: 'LARGE', sector: 'Energy', base_price: 268, annual_drift: 0.11, annual_vol: 0.25, beta: 1.04 },
  { symbol: 'HCLTECH', company_name: 'HCL Technologies Ltd', tier: 'LARGE', sector: 'Information Technology', base_price: 1860, annual_drift: 0.17, annual_vol: 0.19, beta: 0.84 },
  { symbol: 'WIPRO', company_name: 'Wipro Ltd', tier: 'LARGE', sector: 'Information Technology', base_price: 565, annual_drift: 0.12, annual_vol: 0.21, beta: 0.89 },
  { symbol: 'TECHM', company_name: 'Tech Mahindra Ltd', tier: 'LARGE', sector: 'Information Technology', base_price: 1680, annual_drift: 0.14, annual_vol: 0.22, beta: 0.92 },
  { symbol: 'ASIANPAINT', company_name: 'Asian Paints Ltd', tier: 'LARGE', sector: 'Consumer Durables', base_price: 2790, annual_drift: 0.09, annual_vol: 0.17, beta: 0.74 },
  { symbol: 'NESTLEIND', company_name: 'Nestle India Ltd', tier: 'LARGE', sector: 'FMCG', base_price: 2320, annual_drift: 0.12, annual_vol: 0.15, beta: 0.64 },
  { symbol: 'POWERGRID', company_name: 'Power Grid Corporation of India Ltd', tier: 'LARGE', sector: 'Utilities', base_price: 325, annual_drift: 0.15, annual_vol: 0.19, beta: 0.8 },
  { symbol: 'COALINDIA', company_name: 'Coal India Ltd', tier: 'LARGE', sector: 'Metals & Mining', base_price: 442, annual_drift: 0.12, annual_vol: 0.23, beta: 0.96 },
  { symbol: 'TATASTEEL', company_name: 'Tata Steel Ltd', tier: 'LARGE', sector: 'Metals & Mining', base_price: 149, annual_drift: 0.1, annual_vol: 0.28, beta: 1.25 },
  { symbol: 'JSWSTEEL', company_name: 'JSW Steel Ltd', tier: 'LARGE', sector: 'Metals & Mining', base_price: 965, annual_drift: 0.13, annual_vol: 0.26, beta: 1.2 },
  { symbol: 'HINDALCO', company_name: 'Hindalco Industries Ltd', tier: 'LARGE', sector: 'Metals & Mining', base_price: 672, annual_drift: 0.15, annual_vol: 0.27, beta: 1.18 },
  { symbol: 'ADANIPORTS', company_name: 'Adani Ports and Special Economic Zone Ltd', tier: 'LARGE', sector: 'Services', base_price: 1345, annual_drift: 0.17, annual_vol: 0.26, beta: 1.22 },
  { symbol: 'BAJAJFINSV', company_name: 'Bajaj Finserv Ltd', tier: 'LARGE', sector: 'Financial Services', base_price: 1710, annual_drift: 0.15, annual_vol: 0.22, beta: 1.12 },
  { symbol: 'CIPLA', company_name: 'Cipla Ltd', tier: 'LARGE', sector: 'Healthcare', base_price: 1540, annual_drift: 0.16, annual_vol: 0.18, beta: 0.7 },
  { symbol: 'DRREDDY', company_name: "Dr. Reddy's Laboratories Ltd", tier: 'LARGE', sector: 'Healthcare', base_price: 1290, annual_drift: 0.14, annual_vol: 0.18, beta: 0.69 },
  { symbol: 'APOLLOHOSP', company_name: 'Apollo Hospitals Enterprise Ltd', tier: 'LARGE', sector: 'Healthcare', base_price: 6940, annual_drift: 0.19, annual_vol: 0.21, beta: 0.86 },
  { symbol: 'EICHERMOT', company_name: 'Eicher Motors Ltd', tier: 'LARGE', sector: 'Automobile', base_price: 4910, annual_drift: 0.17, annual_vol: 0.2, beta: 0.92 },
  { symbol: 'GRASIM', company_name: 'Grasim Industries Ltd', tier: 'LARGE', sector: 'Construction Materials', base_price: 2630, annual_drift: 0.14, annual_vol: 0.21, beta: 1.02 },
  { symbol: 'HEROMOTOCO', company_name: 'Hero MotoCorp Ltd', tier: 'LARGE', sector: 'Automobile', base_price: 4840, annual_drift: 0.13, annual_vol: 0.21, beta: 0.89 },
  { symbol: 'TRENT', company_name: 'Trent Ltd', tier: 'LARGE', sector: 'Consumer Services', base_price: 6680, annual_drift: 0.25, annual_vol: 0.28, beta: 1.14 },
  { symbol: 'BEL', company_name: 'Bharat Electronics Ltd', tier: 'LARGE', sector: 'Capital Goods', base_price: 294, annual_drift: 0.22, annual_vol: 0.26, beta: 1.12 },
  { symbol: 'TATACONSUM', company_name: 'Tata Consumer Products Ltd', tier: 'LARGE', sector: 'FMCG', base_price: 985, annual_drift: 0.13, annual_vol: 0.18, beta: 0.78 },
  { symbol: 'SBILIFE', company_name: 'SBI Life Insurance Company Ltd', tier: 'LARGE', sector: 'Financial Services', base_price: 1580, annual_drift: 0.15, annual_vol: 0.19, beta: 0.86 },
  { symbol: 'HDFCLIFE', company_name: 'HDFC Life Insurance Company Ltd', tier: 'LARGE', sector: 'Financial Services', base_price: 675, annual_drift: 0.13, annual_vol: 0.19, beta: 0.84 },
  { symbol: 'SHRIRAMFIN', company_name: 'Shriram Finance Ltd', tier: 'LARGE', sector: 'Financial Services', base_price: 625, annual_drift: 0.19, annual_vol: 0.24, beta: 1.14 },
  { symbol: 'INDIGO', company_name: 'InterGlobe Aviation Ltd', tier: 'LARGE', sector: 'Services', base_price: 4410, annual_drift: 0.2, annual_vol: 0.26, beta: 1.05 },
  { symbol: 'BPCL', company_name: 'Bharat Petroleum Corporation Ltd', tier: 'LARGE', sector: 'Energy', base_price: 312, annual_drift: 0.11, annual_vol: 0.25, beta: 1.02 },

  // Tier 2: Nifty Next 50 / Nifty Midcap 150 (45)
  { symbol: 'HAL', company_name: 'Hindustan Aeronautics Ltd', tier: 'MID', sector: 'Capital Goods', base_price: 4390, annual_drift: 0.22, annual_vol: 0.27, beta: 1.15 },
  { symbol: 'DMART', company_name: 'Avenue Supermarts Ltd', tier: 'MID', sector: 'Consumer Services', base_price: 3920, annual_drift: 0.15, annual_vol: 0.21, beta: 0.82 },
  { symbol: 'PIDILITIND', company_name: 'Pidilite Industries Ltd', tier: 'MID', sector: 'Chemicals', base_price: 3080, annual_drift: 0.15, annual_vol: 0.17, beta: 0.76 },
  { symbol: 'SIEMENS', company_name: 'Siemens Ltd', tier: 'MID', sector: 'Capital Goods', base_price: 7180, annual_drift: 0.21, annual_vol: 0.23, beta: 1.02 },
  { symbol: 'ABB', company_name: 'ABB India Ltd', tier: 'MID', sector: 'Capital Goods', base_price: 7460, annual_drift: 0.2, annual_vol: 0.24, beta: 1.04 },
  { symbol: 'DLF', company_name: 'DLF Ltd', tier: 'MID', sector: 'Realty', base_price: 842, annual_drift: 0.18, annual_vol: 0.27, beta: 1.24 },
  { symbol: 'HAVELLS', company_name: 'Havells India Ltd', tier: 'MID', sector: 'Consumer Durables', base_price: 1715, annual_drift: 0.16, annual_vol: 0.2, beta: 0.9 },
  { symbol: 'CHOLAFIN', company_name: 'Cholamandalam Investment and Finance Company Ltd', tier: 'MID', sector: 'Financial Services', base_price: 1320, annual_drift: 0.19, annual_vol: 0.25, beta: 1.18 },
  { symbol: 'TVSMOTOR', company_name: 'TVS Motor Company Ltd', tier: 'MID', sector: 'Automobile', base_price: 2560, annual_drift: 0.22, annual_vol: 0.23, beta: 0.96 },
  { symbol: 'CUMMINSIND', company_name: 'Cummins India Ltd', tier: 'MID', sector: 'Capital Goods', base_price: 3420, annual_drift: 0.21, annual_vol: 0.23, beta: 0.95 },
  { symbol: 'TORNTPHARM', company_name: 'Torrent Pharmaceuticals Ltd', tier: 'MID', sector: 'Healthcare', base_price: 3310, annual_drift: 0.18, annual_vol: 0.18, beta: 0.72 },
  { symbol: 'LUPIN', company_name: 'Lupin Ltd', tier: 'MID', sector: 'Healthcare', base_price: 2140, annual_drift: 0.19, annual_vol: 0.23, beta: 0.85 },
  { symbol: 'AUROPHARMA', company_name: 'Aurobindo Pharma Ltd', tier: 'MID', sector: 'Healthcare', base_price: 1315, annual_drift: 0.15, annual_vol: 0.23, beta: 0.88 },
  { symbol: 'DIVISLAB', company_name: "Divi's Laboratories Ltd", tier: 'MID', sector: 'Healthcare', base_price: 5890, annual_drift: 0.17, annual_vol: 0.21, beta: 0.82 },
  { symbol: 'GODREJCP', company_name: 'Godrej Consumer Products Ltd', tier: 'MID', sector: 'FMCG', base_price: 1210, annual_drift: 0.13, annual_vol: 0.19, beta: 0.75 },
  { symbol: 'BRITANNIA', company_name: 'Britannia Industries Ltd', tier: 'MID', sector: 'FMCG', base_price: 5140, annual_drift: 0.14, annual_vol: 0.16, beta: 0.68 },
  { symbol: 'DABUR', company_name: 'Dabur India Ltd', tier: 'MID', sector: 'FMCG', base_price: 535, annual_drift: 0.1, annual_vol: 0.17, beta: 0.7 },
  { symbol: 'MARICO', company_name: 'Marico Ltd', tier: 'MID', sector: 'FMCG', base_price: 635, annual_drift: 0.14, annual_vol: 0.17, beta: 0.69 },
  { symbol: 'COLPAL', company_name: 'Colgate-Palmolive India Ltd', tier: 'MID', sector: 'FMCG', base_price: 2890, annual_drift: 0.16, annual_vol: 0.18, beta: 0.66 },
  { symbol: 'VBL', company_name: 'Varun Beverages Ltd', tier: 'MID', sector: 'FMCG', base_price: 618, annual_drift: 0.21, annual_vol: 0.24, beta: 0.94 },
  { symbol: 'IOC', company_name: 'Indian Oil Corporation Ltd', tier: 'MID', sector: 'Energy', base_price: 146, annual_drift: 0.09, annual_vol: 0.24, beta: 0.98 },
  { symbol: 'PFC', company_name: 'Power Finance Corporation Ltd', tier: 'MID', sector: 'Financial Services', base_price: 472, annual_drift: 0.18, annual_vol: 0.29, beta: 1.28 },
  { symbol: 'RECLTD', company_name: 'REC Ltd', tier: 'MID', sector: 'Financial Services', base_price: 534, annual_drift: 0.17, annual_vol: 0.3, beta: 1.3 },
  { symbol: 'POLYCAB', company_name: 'Polycab India Ltd', tier: 'MID', sector: 'Capital Goods', base_price: 6780, annual_drift: 0.23, annual_vol: 0.26, beta: 1.08 },
  { symbol: 'PERSISTENT', company_name: 'Persistent Systems Ltd', tier: 'MID', sector: 'Information Technology', base_price: 5640, annual_drift: 0.25, annual_vol: 0.25, beta: 1.02 },
  { symbol: 'COFORGE', company_name: 'Coforge Ltd', tier: 'MID', sector: 'Information Technology', base_price: 7920, annual_drift: 0.24, annual_vol: 0.25, beta: 1.04 },
  { symbol: 'MPHASIS', company_name: 'Mphasis Ltd', tier: 'MID', sector: 'Information Technology', base_price: 2940, annual_drift: 0.16, annual_vol: 0.22, beta: 0.94 },
  { symbol: 'INDHOTEL', company_name: 'The Indian Hotels Company Ltd', tier: 'MID', sector: 'Consumer Services', base_price: 765, annual_drift: 0.23, annual_vol: 0.24, beta: 1.02 },
  { symbol: 'MAXHEALTH', company_name: 'Max Healthcare Institute Ltd', tier: 'MID', sector: 'Healthcare', base_price: 1020, annual_drift: 0.22, annual_vol: 0.23, beta: 0.88 },
  { symbol: 'DIXON', company_name: 'Dixon Technologies India Ltd', tier: 'MID', sector: 'Consumer Durables', base_price: 14850, annual_drift: 0.27, annual_vol: 0.3, beta: 1.18 },
  { symbol: 'CGPOWER', company_name: 'CG Power and Industrial Solutions Ltd', tier: 'MID', sector: 'Capital Goods', base_price: 735, annual_drift: 0.2, annual_vol: 0.28, beta: 1.15 },
  { symbol: 'BHEL', company_name: 'Bharat Heavy Electricals Ltd', tier: 'MID', sector: 'Capital Goods', base_price: 248, annual_drift: 0.13, annual_vol: 0.32, beta: 1.32 },
  { symbol: 'FEDERALBNK', company_name: 'The Federal Bank Ltd', tier: 'MID', sector: 'Financial Services', base_price: 204, annual_drift: 0.17, annual_vol: 0.22, beta: 1.05 },
  { symbol: 'IDFCFIRSTB', company_name: 'IDFC First Bank Ltd', tier: 'MID', sector: 'Financial Services', base_price: 68, annual_drift: 0.1, annual_vol: 0.26, beta: 1.15 },
  { symbol: 'AUBANK', company_name: 'AU Small Finance Bank Ltd', tier: 'MID', sector: 'Financial Services', base_price: 615, annual_drift: 0.12, annual_vol: 0.25, beta: 1.08 },
  { symbol: 'ASHOKLEY', company_name: 'Ashok Leyland Ltd', tier: 'MID', sector: 'Automobile', base_price: 228, annual_drift: 0.16, annual_vol: 0.25, beta: 1.1 },
  { symbol: 'BHARATFORG', company_name: 'Bharat Forge Ltd', tier: 'MID', sector: 'Automobile', base_price: 1380, annual_drift: 0.15, annual_vol: 0.25, beta: 1.12 },
  { symbol: 'ESCORTS', company_name: 'Escorts Kubota Ltd', tier: 'MID', sector: 'Automobile', base_price: 3690, annual_drift: 0.14, annual_vol: 0.23, beta: 0.96 },
  { symbol: 'MRF', company_name: 'MRF Ltd', tier: 'MID', sector: 'Automobile', base_price: 128400, annual_drift: 0.12, annual_vol: 0.18, beta: 0.78 },
  { symbol: 'PAGEIND', company_name: 'Page Industries Ltd', tier: 'MID', sector: 'Textiles', base_price: 44600, annual_drift: 0.15, annual_vol: 0.2, beta: 0.8 },
  { symbol: 'ASTRAL', company_name: 'Astral Ltd', tier: 'MID', sector: 'Capital Goods', base_price: 1840, annual_drift: 0.14, annual_vol: 0.22, beta: 0.94 },
  { symbol: 'SUPREMEIND', company_name: 'Supreme Industries Ltd', tier: 'MID', sector: 'Capital Goods', base_price: 4860, annual_drift: 0.18, annual_vol: 0.24, beta: 0.98 },
  { symbol: 'TIINDIA', company_name: 'Tube Investments of India Ltd', tier: 'MID', sector: 'Automobile', base_price: 3790, annual_drift: 0.18, annual_vol: 0.25, beta: 1.04 },
  { symbol: 'PIIND', company_name: 'PI Industries Ltd', tier: 'MID', sector: 'Chemicals', base_price: 4190, annual_drift: 0.16, annual_vol: 0.2, beta: 0.82 },
  { symbol: 'SRF', company_name: 'SRF Ltd', tier: 'MID', sector: 'Chemicals', base_price: 2340, annual_drift: 0.14, annual_vol: 0.22, beta: 0.92 },

  // Tier 3: Nifty Smallcap 250 (30)
  { symbol: 'CDSL', company_name: 'Central Depository Services India Ltd', tier: 'SMALL', sector: 'Financial Services', base_price: 1620, annual_drift: 0.28, annual_vol: 0.3, beta: 1.26 },
  { symbol: 'MCX', company_name: 'Multi Commodity Exchange of India Ltd', tier: 'SMALL', sector: 'Financial Services', base_price: 5980, annual_drift: 0.29, annual_vol: 0.31, beta: 1.22 },
  { symbol: 'ANGELONE', company_name: 'Angel One Ltd', tier: 'SMALL', sector: 'Financial Services', base_price: 2890, annual_drift: 0.24, annual_vol: 0.34, beta: 1.35 },
  { symbol: 'IEX', company_name: 'Indian Energy Exchange Ltd', tier: 'SMALL', sector: 'Financial Services', base_price: 186, annual_drift: 0.18, annual_vol: 0.28, beta: 1.12 },
  { symbol: 'AFFLE', company_name: 'Affle India Ltd', tier: 'SMALL', sector: 'Information Technology', base_price: 1640, annual_drift: 0.22, annual_vol: 0.27, beta: 1.08 },
  { symbol: 'CYIENT', company_name: 'Cyient Ltd', tier: 'SMALL', sector: 'Information Technology', base_price: 1910, annual_drift: 0.17, annual_vol: 0.25, beta: 1.04 },
  { symbol: 'SONATSOFTW', company_name: 'Sonata Software Ltd', tier: 'SMALL', sector: 'Information Technology', base_price: 645, annual_drift: 0.19, annual_vol: 0.28, beta: 1.1 },
  { symbol: 'ZENSARTECH', company_name: 'Zensar Technologies Ltd', tier: 'SMALL', sector: 'Information Technology', base_price: 765, annual_drift: 0.23, annual_vol: 0.27, beta: 1.06 },
  { symbol: 'BSOFT', company_name: 'Birlasoft Ltd', tier: 'SMALL', sector: 'Information Technology', base_price: 595, annual_drift: 0.16, annual_vol: 0.27, beta: 1.08 },
  { symbol: 'LALPATHLAB', company_name: 'Dr. Lal PathLabs Ltd', tier: 'SMALL', sector: 'Healthcare', base_price: 3040, annual_drift: 0.19, annual_vol: 0.22, beta: 0.78 },
  { symbol: 'METROPOLIS', company_name: 'Metropolis Healthcare Ltd', tier: 'SMALL', sector: 'Healthcare', base_price: 2140, annual_drift: 0.17, annual_vol: 0.24, beta: 0.85 },
  { symbol: 'GRANULES', company_name: 'Granules India Ltd', tier: 'SMALL', sector: 'Healthcare', base_price: 585, annual_drift: 0.2, annual_vol: 0.25, beta: 0.88 },
  { symbol: 'NATCOPHARM', company_name: 'Natco Pharma Ltd', tier: 'SMALL', sector: 'Healthcare', base_price: 1390, annual_drift: 0.24, annual_vol: 0.27, beta: 0.92 },
  { symbol: 'CERA', company_name: 'Cera Sanitaryware Ltd', tier: 'SMALL', sector: 'Consumer Durables', base_price: 7520, annual_drift: 0.16, annual_vol: 0.23, beta: 0.88 },
  { symbol: 'FINPIPE', company_name: 'Finolex Industries Ltd', tier: 'SMALL', sector: 'Capital Goods', base_price: 294, annual_drift: 0.17, annual_vol: 0.26, beta: 1.02 },
  { symbol: 'CENTURYPLY', company_name: 'Century Plyboards India Ltd', tier: 'SMALL', sector: 'Consumer Durables', base_price: 815, annual_drift: 0.18, annual_vol: 0.25, beta: 1.0 },
  { symbol: 'CASTROLIND', company_name: 'Castrol India Ltd', tier: 'SMALL', sector: 'Energy', base_price: 212, annual_drift: 0.15, annual_vol: 0.24, beta: 0.9 },
  { symbol: 'CARBORUNIV', company_name: 'Carborundum Universal Ltd', tier: 'SMALL', sector: 'Capital Goods', base_price: 1410, annual_drift: 0.19, annual_vol: 0.24, beta: 0.96 },
  { symbol: 'GRINDWELL', company_name: 'Grindwell Norton Ltd', tier: 'SMALL', sector: 'Capital Goods', base_price: 2240, annual_drift: 0.18, annual_vol: 0.22, beta: 0.88 },
  { symbol: 'DATAPATTNS', company_name: 'Data Patterns India Ltd', tier: 'SMALL', sector: 'Capital Goods', base_price: 2490, annual_drift: 0.26, annual_vol: 0.33, beta: 1.28 },
  { symbol: 'KARURVYSYA', company_name: 'Karur Vysya Bank Ltd', tier: 'SMALL', sector: 'Financial Services', base_price: 228, annual_drift: 0.21, annual_vol: 0.25, beta: 1.04 },
  { symbol: 'CUB', company_name: 'City Union Bank Ltd', tier: 'SMALL', sector: 'Financial Services', base_price: 174, annual_drift: 0.16, annual_vol: 0.24, beta: 0.98 },
  { symbol: 'REDINGTON', company_name: 'Redington Ltd', tier: 'SMALL', sector: 'Services', base_price: 196, annual_drift: 0.18, annual_vol: 0.26, beta: 1.06 },
  { symbol: 'CIEINDIA', company_name: 'CIE Automotive India Ltd', tier: 'SMALL', sector: 'Automobile', base_price: 515, annual_drift: 0.15, annual_vol: 0.24, beta: 0.98 },
  { symbol: 'CRAFTSMAN', company_name: 'Craftsman Automation Ltd', tier: 'SMALL', sector: 'Automobile', base_price: 5320, annual_drift: 0.21, annual_vol: 0.27, beta: 1.12 },
  { symbol: 'CHAMBLFERT', company_name: 'Chambal Fertilisers and Chemicals Ltd', tier: 'SMALL', sector: 'Chemicals', base_price: 495, annual_drift: 0.17, annual_vol: 0.27, beta: 1.05 },
  { symbol: 'TEJASNET', company_name: 'Tejas Networks Ltd', tier: 'SMALL', sector: 'Telecommunication', base_price: 1240, annual_drift: 0.2, annual_vol: 0.34, beta: 1.32 },
  { symbol: 'HFCL', company_name: 'HFCL Ltd', tier: 'SMALL', sector: 'Telecommunication', base_price: 132, annual_drift: 0.14, annual_vol: 0.33, beta: 1.3 },
  { symbol: 'RADICO', company_name: 'Radico Khaitan Ltd', tier: 'SMALL', sector: 'FMCG', base_price: 2290, annual_drift: 0.22, annual_vol: 0.25, beta: 0.94 },
  { symbol: 'FSL', company_name: 'Firstsource Solutions Ltd', tier: 'SMALL', sector: 'Services', base_price: 362, annual_drift: 0.23, annual_vol: 0.28, beta: 1.1 },
];

export const STARTER_EQUITIES: EquityUniverseSpec[] = RAW_EQUITIES.map((item) => ({
  symbol: item.symbol,
  yf_ticker: `${item.symbol}.NS`,
  company_name: item.company_name,
  tier: item.tier,
  index_membership:
    item.tier === 'LARGE'
      ? ['NIFTY 500', 'NIFTY 50', 'NIFTY 200']
      : item.tier === 'MID'
        ? ['NIFTY 500', 'NIFTY MIDCAP 150', 'NIFTY 200']
        : ['NIFTY 500', 'NIFTY SMALLCAP 250'],
  sector: item.sector,
  base_price: item.base_price,
  annual_drift: item.annual_drift,
  annual_vol: item.annual_vol,
  beta: item.beta,
}));

export function buildBenchmarkUniverse(): BenchmarkUniverseSpec[] {
  const params: Record<string, [number, number, number, number]> = {
    '^CRSLDX': [22450, 0.135, 0.145, 1.0],
    '^NSEI': [24150, 0.125, 0.135, 0.92],
    'NIFTYBEES.NS': [268, 0.125, 0.135, 0.92],
    'MID150BEES.NS': [208, 0.15, 0.175, 1.08],
    'HDFCSML250.NS': [168, 0.16, 0.21, 1.22],
    'SMALLCAP.NS': [175, 0.16, 0.21, 1.22],
    '^CNX200': [13420, 0.138, 0.148, 0.98],
  };

  const out: BenchmarkUniverseSpec[] = [];
  const seen = new Set<string>();

  for (const b of BENCHMARK_DEFINITIONS) {
    for (const [ticker, label] of [
      [b.yfTicker, b.displayName],
      [b.fallbackYfTicker, `${b.displayName} (Fallback)`],
    ] as const) {
      if (!ticker || seen.has(ticker)) continue;
      seen.add(ticker);
      const [base_price, annual_drift, annual_vol, beta] = params[ticker] ?? [
        10000, 0.14, 0.16, 1.0,
      ];
      out.push({
        symbol: ticker,
        yf_ticker: ticker,
        company_name: label,
        index_membership: ['BENCHMARK', b.universe],
        sector: 'Benchmark',
        base_price,
        annual_drift,
        annual_vol,
        beta,
      });
    }
  }
  return out;
}
