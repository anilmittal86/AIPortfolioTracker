import ExcelJS from 'exceljs';
import { formatModelLabel } from '@/lib/format';
import { getMarketConfig } from '@/lib/markets/registry';
import {
  computeHoldingDailyTurnover,
  isFinancialServicesSector,
} from '@/lib/portfolios/fundamentals';
import type { PortfolioDetailResponse } from '@/lib/portfolios/service';

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF111111' },
};

const HEADER_FONT: Partial<ExcelJS.Font> = {
  bold: true,
  color: { argb: 'FFFFFFFF' },
  size: 10,
};

const SUBTLE_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFAFAFA' },
};

const HAIRLINE_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFE5E7EB' } },
  bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } },
  left: { style: 'thin', color: { argb: 'FFE5E7EB' } },
  right: { style: 'thin', color: { argb: 'FFE5E7EB' } },
};

const PCT_NUM_FMT = '0.00%';
const SIGNED_PCT_NUM_FMT = '+0.00%;-0.00%;0.00%';
const PRICE_NUM_FMT = '#,##0.00';
const UNITS_NUM_FMT = '#,##0.0000';

export function sanitizeExcelCellString(value: string): string {
  if (!value) return value;
  const trimmed = value.trim();
  if (
    /^[\t\r]/.test(value) ||
    (trimmed.length > 0 && /^[=+\-@\t\r]/.test(trimmed))
  ) {
    return `'${value}`;
  }
  return value;
}

function styleHeaderRow(row: ExcelJS.Row, colCount: number): void {
  row.height = 22;
  for (let c = 1; c <= colCount; c++) {
    const cell = row.getCell(c);
    cell.fill = HEADER_FILL;
    cell.font = HEADER_FONT;
    cell.border = HAIRLINE_BORDER;
    cell.alignment = {
      vertical: 'middle',
      horizontal:
        (c >= 4 && colCount >= 10 && c <= 9) || (colCount >= 20 && c >= 12)
          ? 'right'
          : 'left',
    };
  }
}

export async function buildPortfolioWorkbookBuffer(
  detail: PortfolioDetailResponse
): Promise<Uint8Array<ArrayBuffer>> {
  const { portfolio, metrics, holdings } = detail;
  const marketCfg = getMarketConfig(portfolio.market);
  const currencyCode = portfolio.currency || marketCfg.currency;
  const benchmarkLabel = `${portfolio.benchmark_name || marketCfg.benchmarkName} (${portfolio.benchmark_symbol || marketCfg.benchmarkSymbol})`;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'AI Portfolio Benchmark';
  workbook.created = new Date();
  workbook.views = [
    {
      x: 0,
      y: 0,
      width: 10000,
      height: 20000,
      firstSheet: 0,
      activeTab: 1,
      visibility: 'visible',
    },
  ];

  // =========================================================================
  // Sheet 1: Summary
  // =========================================================================
  const summarySheet = workbook.addWorksheet('Summary');
  summarySheet.columns = [
    { key: 'col1', width: 28 },
    { key: 'col2', width: 24 },
    { key: 'col3', width: 24 },
    { key: 'col4', width: 24 },
  ];

  const titleBanner = summarySheet.addRow([
    sanitizeExcelCellString(portfolio.title),
  ]);
  titleBanner.getCell(1).font = { bold: true, size: 14, color: { argb: 'FF111111' } };
  summarySheet.mergeCells('A1:D1');
  summarySheet.addRow([]);

  const metaHeader = summarySheet.addRow(['Portfolio Metadata', 'Value']);
  styleHeaderRow(metaHeader, 2);

  const metaRows: Array<[string, string | number, string?]> = [
    ['Portfolio Title', sanitizeExcelCellString(portfolio.title)],
    ['Slug', sanitizeExcelCellString(portfolio.slug)],
    ['Model', sanitizeExcelCellString(formatModelLabel(portfolio.model_id))],
    ['Provider', sanitizeExcelCellString(portfolio.model_provider)],
    ['Inception Date (T0)', portfolio.t0_price_date],
    ['Prices As Of', metrics.as_of_date ?? portfolio.t0_price_date],
    ['Holdings Count', holdings.length, '#,##0'],
    [`Initial Notional Capital (${currencyCode})`, portfolio.initial_capital, PRICE_NUM_FMT],
    ['Verbatim Prompt', sanitizeExcelCellString(portfolio.prompt_text)],
  ];

  metaRows.forEach(([label, val, numFmt], idx) => {
    const row = summarySheet.addRow([label, val]);
    const c1 = row.getCell(1);
    const c2 = row.getCell(2);
    c1.font = { bold: true, size: 10, color: { argb: 'FF374151' } };
    c2.font = { size: 10, color: { argb: 'FF111111' } };
    c1.border = HAIRLINE_BORDER;
    c2.border = HAIRLINE_BORDER;
    if (idx % 2 === 1) {
      c1.fill = SUBTLE_FILL;
      c2.fill = SUBTLE_FILL;
    }
    if (numFmt) {
      c2.numFmt = numFmt;
      c2.alignment = { horizontal: 'right', vertical: 'middle' };
    }
    if (label === 'Verbatim Prompt') {
      summarySheet.mergeCells(row.number, 2, row.number, 4);
      for (let col = 2; col <= 4; col++) {
        row.getCell(col).border = HAIRLINE_BORDER;
      }
      c2.alignment = { wrapText: true, vertical: 'top' };
      const estimatedLines = Math.max(
        2,
        Math.ceil(String(val).length / 68)
      );
      row.height = Math.min(180, estimatedLines * 15);
    }
  });

  summarySheet.addRow([]);

  const perfHeader = summarySheet.addRow([
    'Horizon',
    'Portfolio Return',
    benchmarkLabel,
    'Spread',
  ]);
  styleHeaderRow(perfHeader, 4);
  for (let c = 2; c <= 4; c++) {
    perfHeader.getCell(c).alignment = { horizontal: 'right', vertical: 'middle' };
  }

  const horizons: Array<{
    label: string;
    portVal: number | null;
    benchVal: number | null;
  }> = [
    {
      label: 'Since Inception',
      portVal: metrics.return_itd,
      benchVal: metrics.benchmark_itd,
    },
    ...(metrics.return_1m !== null || metrics.benchmark_1m !== null
      ? [
          {
            label: '1M',
            portVal: metrics.return_1m,
            benchVal: metrics.benchmark_1m,
          },
        ]
      : []),
    {
      label: '3M',
      portVal: metrics.return_3m,
      benchVal: metrics.benchmark_3m,
    },
    {
      label: '6M',
      portVal: metrics.return_6m,
      benchVal: metrics.benchmark_6m,
    },
    {
      label: '1Y',
      portVal: metrics.return_1y,
      benchVal: metrics.benchmark_1y,
    },
  ];

  horizons.forEach((h, idx) => {
    const spread =
      h.portVal !== null && h.benchVal !== null ? h.portVal - h.benchVal : null;
    const row = summarySheet.addRow([
      h.label,
      h.portVal !== null ? h.portVal / 100 : '—',
      h.benchVal !== null ? h.benchVal / 100 : '—',
      spread !== null ? spread / 100 : '—',
    ]);
    row.getCell(1).font = { bold: true, size: 10, color: { argb: 'FF111111' } };
    for (let c = 1; c <= 4; c++) {
      const cell = row.getCell(c);
      cell.border = HAIRLINE_BORDER;
      if (idx % 2 === 1) cell.fill = SUBTLE_FILL;
      if (c >= 2) {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
        if (typeof cell.value === 'number') {
          cell.numFmt = SIGNED_PCT_NUM_FMT;
        }
      }
    }
  });

  if (portfolio.rejected_symbols.length > 0) {
    summarySheet.addRow([]);
    const rejSectionTitle = summarySheet.addRow([
      'Omitted Tickers Before Lock',
    ]);
    rejSectionTitle.getCell(1).font = {
      bold: true,
      size: 11,
      color: { argb: 'FF111111' },
    };

    const rejHeader = summarySheet.addRow([
      'Symbol',
      'Original Weight',
      'Reason',
      '',
    ]);
    summarySheet.mergeCells(rejHeader.number, 3, rejHeader.number, 4);
    styleHeaderRow(rejHeader, 4);
    rejHeader.getCell(2).alignment = {
      horizontal: 'right',
      vertical: 'middle',
    };

    portfolio.rejected_symbols.forEach((r, idx) => {
      const row = summarySheet.addRow([
        sanitizeExcelCellString(r.symbol),
        r.weight_pct / 100,
        sanitizeExcelCellString(r.reason),
      ]);
      summarySheet.mergeCells(row.number, 3, row.number, 4);
      row.getCell(2).numFmt = PCT_NUM_FMT;
      row.getCell(2).alignment = { horizontal: 'right', vertical: 'middle' };
      row.getCell(3).alignment = { wrapText: true, vertical: 'top' };
      const reasonLines = Math.max(1, Math.ceil(r.reason.length / 44));
      if (reasonLines > 1) {
        row.height = Math.min(80, reasonLines * 15);
      }
      for (let c = 1; c <= 4; c++) {
        row.getCell(c).border = HAIRLINE_BORDER;
        if (idx % 2 === 1) row.getCell(c).fill = SUBTLE_FILL;
      }
    });
  }

  // =========================================================================
  // Sheet 2: Holdings
  // =========================================================================
  const holdingsSheet = workbook.addWorksheet('Holdings', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  holdingsSheet.columns = [
    { key: 'symbol', width: 15 },
    { key: 'yf_ticker', width: 18 },
    { key: 'company_name', width: 34 },
    { key: 'weight', width: 12 },
    { key: 'entry_price', width: 18 },
    { key: 'latest_price', width: 18 },
    { key: 'units', width: 14 },
    { key: 'stock_return', width: 15 },
    { key: 'contribution', width: 15 },
    { key: 'rationale', width: 48 },
    { key: 'weight_rationale', width: 38 },
    { key: 'trailing_pe', width: 10 },
    { key: 'price_to_book', width: 10 },
    { key: 'roe', width: 11 },
    { key: 'revenue_growth_yoy', width: 14 },
    { key: 'earnings_growth_yoy', width: 14 },
    { key: 'debt_to_equity', width: 15 },
    { key: 'institutions_pct', width: 15 },
    { key: 'insiders_pct', width: 12 },
    { key: 'avg_daily_turnover', width: 22 },
  ];

  const holdingsHeader = holdingsSheet.addRow([
    'Ticker',
    'Yahoo Ticker',
    'Company',
    'Weight',
    `Entry Close (${currencyCode})`,
    `Latest Close (${currencyCode})`,
    'Units',
    'Stock Return',
    'Contribution',
    'Rationale',
    'Weight Rationale',
    'P/E',
    'P/B',
    'ROE (%)',
    'Sales YoY (%)',
    'Profit YoY (%)',
    'Debt/Equity (x)',
    'Institutional (%)',
    'Insider (%)',
    `Avg Daily Turnover (${currencyCode})`,
  ]);
  styleHeaderRow(holdingsHeader, 20);
  holdingsSheet.autoFilter = 'A1:T1';

  holdings.forEach((h, idx) => {
    const rationale = sanitizeExcelCellString(h.rationale);
    const weightRationale = h.weight_rationale
      ? sanitizeExcelCellString(h.weight_rationale)
      : '';
    const f = h.fundamentals;
    const isFin = isFinancialServicesSector(h.sector);
    const turnover =
      h.avg_daily_turnover ??
      computeHoldingDailyTurnover(f?.avg_daily_volume, h.latest_price);
    const row = holdingsSheet.addRow([
      sanitizeExcelCellString(h.symbol),
      sanitizeExcelCellString(h.yf_ticker),
      sanitizeExcelCellString(h.company_name),
      h.weight_pct / 100,
      h.entry_price,
      h.latest_price,
      h.units,
      h.stock_return_pct / 100,
      h.contribution_pct / 100,
      rationale,
      weightRationale,
      f?.trailing_pe ?? '—',
      f?.price_to_book ?? '—',
      f?.roe ?? '—',
      f?.revenue_growth_yoy ?? '—',
      f?.earnings_growth_yoy ?? '—',
      isFin ? '—' : (f?.debt_to_equity ?? '—'),
      f?.institutions_pct ?? '—',
      f?.insiders_pct ?? '—',
      turnover ?? '—',
    ]);

    row.getCell(4).numFmt = PCT_NUM_FMT;
    row.getCell(5).numFmt = PRICE_NUM_FMT;
    row.getCell(6).numFmt = PRICE_NUM_FMT;
    row.getCell(7).numFmt = UNITS_NUM_FMT;
    row.getCell(8).numFmt = SIGNED_PCT_NUM_FMT;
    row.getCell(9).numFmt = SIGNED_PCT_NUM_FMT;
    if (typeof row.getCell(12).value === 'number') row.getCell(12).numFmt = '0.0"x"';
    if (typeof row.getCell(13).value === 'number') row.getCell(13).numFmt = '0.0"x"';
    if (typeof row.getCell(14).value === 'number') row.getCell(14).numFmt = '0.0%';
    if (typeof row.getCell(15).value === 'number') row.getCell(15).numFmt = '+0.0%;-0.0%;0.0%';
    if (typeof row.getCell(16).value === 'number') row.getCell(16).numFmt = '+0.0%;-0.0%;0.0%';
    if (typeof row.getCell(17).value === 'number') row.getCell(17).numFmt = '0.00"x"';
    if (typeof row.getCell(18).value === 'number') row.getCell(18).numFmt = '0.0%';
    if (typeof row.getCell(19).value === 'number') row.getCell(19).numFmt = '0.0%';
    if (typeof row.getCell(20).value === 'number') row.getCell(20).numFmt = '#,##0';

    const rationaleLines = Math.max(
      1,
      Math.ceil(rationale.length / 44),
      Math.ceil(weightRationale.length / 36)
    );
    if (rationaleLines > 1) {
      row.height = Math.min(90, rationaleLines * 15);
    }

    for (let c = 1; c <= 20; c++) {
      const cell = row.getCell(c);
      cell.border = HAIRLINE_BORDER;
      if (idx % 2 === 1) {
        cell.fill = SUBTLE_FILL;
      }
      if ((c >= 4 && c <= 9) || c >= 12) {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      } else if (c === 10 || c === 11) {
        cell.alignment = { wrapText: true, vertical: 'top' };
      } else {
        cell.alignment = { vertical: 'middle' };
      }
    }
  });

  const lastDataRow = holdings.length + 1;
  const totalWeightSum =
    holdings.reduce((sum, h) => sum + h.weight_pct, 0) / 100;
  const totalContribSum =
    holdings.reduce((sum, h) => sum + h.contribution_pct, 0) / 100;

  const totalRow = holdingsSheet.addRow([
    holdings.length > 0
      ? { formula: `COUNTA(A2:A${lastDataRow})`, result: holdings.length }
      : 0,
    '',
    'Total',
    holdings.length > 0
      ? { formula: `SUM(D2:D${lastDataRow})`, result: totalWeightSum }
      : 0,
    '',
    '',
    '',
    '',
    holdings.length > 0
      ? { formula: `SUM(I2:I${lastDataRow})`, result: totalContribSum }
      : 0,
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
  ]);

  totalRow.height = 22;
  totalRow.getCell(1).numFmt = '#,##0';
  totalRow.getCell(4).numFmt = PCT_NUM_FMT;
  totalRow.getCell(9).numFmt = SIGNED_PCT_NUM_FMT;

  for (let c = 1; c <= 20; c++) {
    const cell = totalRow.getCell(c);
    cell.font = { bold: true, size: 10, color: { argb: 'FF111111' } };
    cell.fill = SUBTLE_FILL;
    cell.border = HAIRLINE_BORDER;
    cell.alignment = {
      vertical: 'middle',
      horizontal: c === 1 || (c >= 4 && c <= 9) ? 'right' : 'left',
    };
  }

  const raw = await workbook.xlsx.writeBuffer();
  const source = new Uint8Array(raw instanceof ArrayBuffer ? raw : (raw as ArrayBuffer));
  const out = new Uint8Array(new ArrayBuffer(source.byteLength));
  out.set(source);
  return out;
}
