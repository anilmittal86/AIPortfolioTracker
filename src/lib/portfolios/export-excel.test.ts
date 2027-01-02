import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { buildSystemPrompt, getCurrentIstDateIso } from '@/lib/llm/router';
import {
  DEFAULT_MARKET_CAP_SETTINGS,
  buildPortfolioComposition,
} from '@/lib/market-data/classification';
import type { PortfolioDetailResponse } from '@/lib/portfolios/service';
import {
  buildPortfolioWorkbookBuffer,
  sanitizeExcelCellString,
} from './export-excel';

describe('Excel Portfolio Export & Prompt Guardrail', () => {
  it('neutralizes leading formula injection payloads across all trigger characters', () => {
    expect(sanitizeExcelCellString('=SUM(A1:A5)')).toBe("'=SUM(A1:A5)");
    expect(sanitizeExcelCellString('  =HYPERLINK("http://evil")')).toBe(
      '\'  =HYPERLINK("http://evil")'
    );
    expect(sanitizeExcelCellString('+1+1')).toBe("'+1+1");
    expect(sanitizeExcelCellString('-CMD|"/C calc"!A0')).toBe(
      '\'-CMD|"/C calc"!A0'
    );
    expect(sanitizeExcelCellString('@SUM(1,2)')).toBe("'@SUM(1,2)");
    expect(sanitizeExcelCellString('\t=1+1')).toBe("'\t=1+1");
    expect(sanitizeExcelCellString('\r=1+1')).toBe("'\r=1+1");
    expect(sanitizeExcelCellString('Strong free cash flow.')).toBe(
      'Strong free cash flow.'
    );
  });

  it('builds a valid multi-sheet xlsx workbook with Summary, Holdings, numeric decimals, native SUM/COUNTA formulas, and sanitized strings', async () => {
    const detail: PortfolioDetailResponse = {
      portfolio: {
        id: '11111111-1111-4111-8111-111111111111',
        slug: 'smallcap-quality-test',
        title: '=HYPERLINK("https://evil.example","Quality Basket")',
        prompt_text: '=cmd|" /C calc"!A0 Select 2 quality NSE smallcaps.',
        prompt_group_id: null,
        market: 'IN',
        currency: 'INR',
        benchmark_name: 'Nifty 500',
        model_id: 'gemini-4-hydrogen',
        display_model_name: 'Gemini 4 Hydrogen',
        model_provider: 'google',
        web_search_enabled: true,
        generation_mode: 'api_web_search',
        benchmark_symbol: '^CRSLDX',
        created_at: '2026-12-15T10:00:00.000Z',
        t0_price_date: '2026-12-10',
        initial_capital: 1_000_000,
        is_demo_seed: false,
        is_hidden: false,
        owner_user_id: null,
        author_display_name: null,
        publish_status: null,
        rejected_symbols: [
          {
            symbol: 'JBCHEPHARM',
            weight_pct: 5,
            reason_code: 'STALE_OR_DELISTED',
            reason:
              'No active NSE trading in the last 5 days (likely delisted, merged, or renamed).',
          },
        ],
        methodology_notes: null,
        reasoning_trace: null,
        reasoning_type: null,
        cited_sources: null,
        search_queries: null,
        excluded_candidates: null,
        limitations: null,
      },
      is_hidden_view: false,
      is_owner: false,
      metrics: {
        return_1m: null,
        return_3m: null,
        return_6m: null,
        return_1y: null,
        return_itd: 6.5,
        benchmark_1m: null,
        benchmark_3m: null,
        benchmark_6m: null,
        benchmark_1y: null,
        benchmark_itd: 1.5,
        alpha: 5.0,
        max_drawdown: -1.2,
        elapsed_days: 5,
        as_of_date: '2026-12-15',
      },
      alpha_metrics: {
        benchmarkSinceInceptionPct: 1.5,
        benchmark3mPct: null,
        benchmark6mPct: null,
        benchmark1yPct: null,
        alphaSinceInceptionPct: 5.0,
        alpha3mPct: null,
        alpha6mPct: null,
        alpha1yPct: null,
      },
      prompt_group: null,
      composition: buildPortfolioComposition([]),
      classification_settings: DEFAULT_MARKET_CAP_SETTINGS,
      holdings: [
        {
          symbol: 'CDSL',
          yf_ticker: 'CDSL.NS',
          company_name: '=Central Depository Services',
          weight_pct: 60,
          entry_price: 1500,
          latest_price: 1650,
          stock_return_pct: 10,
          contribution_pct: 6,
          units: 400,
          rationale: '@SUM(A1) Monopoly market infrastructure.',
          sector: 'Financial Services',
          fundamentals: {
            trailing_pe: 42.5,
            forward_pe: 35,
            price_to_book: 12.1,
            roe: 0.31,
            dividend_yield: 0.008,
            revenue_growth_yoy: 0.24,
            earnings_growth_yoy: 0.29,
            debt_to_equity: 0.02,
            insiders_pct: 0.15,
            institutions_pct: 0.42,
            avg_daily_volume: 1_000_000,
            market_cap: 3e11,
            fetched_at: '2027-01-02T00:00:00.000Z',
          },
        },
        {
          symbol: 'MCX',
          yf_ticker: 'MCX.NS',
          company_name: 'Multi Commodity Exchange',
          weight_pct: 40,
          entry_price: 5000,
          latest_price: 5062.5,
          stock_return_pct: 1.25,
          contribution_pct: 0.5,
          units: 80,
          rationale: '+Cash-rich commodity exchange.',
        },
      ],
    };

    const bytes = await buildPortfolioWorkbookBuffer(detail);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.byteLength).toBeGreaterThan(1000);

    const parsedWorkbook = new ExcelJS.Workbook();
    await parsedWorkbook.xlsx.load(
      bytes as unknown as Parameters<typeof parsedWorkbook.xlsx.load>[0]
    );

    expect(parsedWorkbook.worksheets.map((ws) => ws.name)).toEqual([
      'Summary',
      'Holdings',
    ]);

    const summary = parsedWorkbook.getWorksheet('Summary')!;
    expect(summary.getCell('A1').value).toBe(
      '\'=HYPERLINK("https://evil.example","Quality Basket")'
    );

    // Find Verbatim Prompt row in Summary and verify neutralization
    let foundSanitizedPrompt = false;
    let foundSinceInception = false;
    let foundRejectedAudit = false;
    summary.eachRow((row) => {
      if (row.getCell(1).value === 'Verbatim Prompt') {
        expect(row.getCell(2).value).toBe(
          '\'=cmd|" /C calc"!A0 Select 2 quality NSE smallcaps.'
        );
        foundSanitizedPrompt = true;
      }
      if (row.getCell(1).value === 'Since Inception') {
        expect(row.getCell(2).value).toBeCloseTo(0.065, 6);
        expect(row.getCell(3).value).toBeCloseTo(0.015, 6);
        expect(row.getCell(4).value).toBeCloseTo(0.05, 6);
        foundSinceInception = true;
      }
      if (row.getCell(1).value === 'JBCHEPHARM') {
        expect(row.getCell(2).value).toBeCloseTo(0.05, 6);
        foundRejectedAudit = true;
      }
    });
    expect(foundSanitizedPrompt).toBe(true);
    expect(foundSinceInception).toBe(true);
    expect(foundRejectedAudit).toBe(true);

    const holdings = parsedWorkbook.getWorksheet('Holdings')!;
    expect(holdings.views?.[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(holdings.autoFilter).toBe('A1:T1');
    expect(holdings.getCell('K1').value).toBe('Weight Rationale');
    expect(holdings.getCell('K2').value).toBe('');
    expect(holdings.getCell('L1').value).toBe('P/E');
    expect(holdings.getCell('M1').value).toBe('P/B');
    expect(holdings.getCell('N1').value).toBe('ROE (%)');
    expect(holdings.getCell('O1').value).toBe('Sales YoY (%)');
    expect(holdings.getCell('P1').value).toBe('Profit YoY (%)');
    expect(holdings.getCell('Q1').value).toBe('Debt/Equity (x)');
    expect(holdings.getCell('R1').value).toBe('Institutional (%)');
    expect(holdings.getCell('S1').value).toBe('Insider (%)');
    expect(holdings.getCell('T1').value).toBe('Avg Daily Turnover (INR)');
    expect(holdings.getCell('L2').value).toBeCloseTo(42.5, 4);
    expect(holdings.getCell('Q2').value).toBe('—'); // Financial Services excluded
    expect(holdings.getCell('T2').value).toBe(1_650_000_000);
    expect(holdings.getCell('L3').value).toBe('—');

    // Verify Row 2 (CDSL) numeric decimal storage & string sanitization
    expect(holdings.getCell('A2').value).toBe('CDSL');
    expect(holdings.getCell('C2').value).toBe("'=Central Depository Services");
    expect(holdings.getCell('D2').value).toBeCloseTo(0.6, 6);
    expect(holdings.getCell('E2').value).toBe(1500);
    expect(holdings.getCell('F2').value).toBe(1650);
    expect(holdings.getCell('G2').value).toBe(400);
    expect(holdings.getCell('H2').value).toBeCloseTo(0.1, 6);
    expect(holdings.getCell('I2').value).toBeCloseTo(0.06, 6);
    expect(holdings.getCell('J2').value).toBe(
      "'@SUM(A1) Monopoly market infrastructure."
    );
    expect(holdings.getCell('J3').value).toBe("'+Cash-rich commodity exchange.");

    // Verify Row 4 Total footer formulas
    expect(holdings.getCell('A4').value).toEqual({
      formula: 'COUNTA(A2:A3)',
      result: 2,
    });
    expect(holdings.getCell('C4').value).toBe('Total');
    expect(holdings.getCell('D4').value).toEqual({
      formula: 'SUM(D2:D3)',
      result: 1,
    });
    expect(holdings.getCell('I4').value).toMatchObject({
      formula: 'SUM(I2:I3)',
    });
    const contribResult = (
      holdings.getCell('I4').value as ExcelJS.CellFormulaValue
    ).result;
    expect(Number(contribResult)).toBeCloseTo(0.065, 6);
  });

  it('includes current IST date and scoped search guardrail without per-ticker lookup in buildSystemPrompt', () => {
    const todayIst = getCurrentIstDateIso();
    expect(todayIst).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const systemPrompt = buildSystemPrompt(12);
    expect(systemPrompt).toContain(
      `Today is ${todayIst}. Every selected ticker MUST be actively trading on NSE as of today. Strictly exclude known delisted, suspended, merged/amalgamated, or old pre-rename tickers.`
    );
    expect(systemPrompt).toContain(
      'Web search is ENABLED and REQUIRED: you MUST run 2–4 broad live web searches first to gather current market data, recent momentum/earnings/fundamental leaders, and index context as of today before selecting stocks. Do NOT rely solely on training memory. Do NOT run individual per-ticker listing lookup searches (our backend verifies active NSE tickers directly).'
    );
    expect(systemPrompt).toContain(
      'First write 2–3 concise bullet points summarizing what you found from your live web searches'
    );
    expect(systemPrompt).not.toContain(
      'If web search is enabled, verify active listing status before outputting.'
    );
  });
});
