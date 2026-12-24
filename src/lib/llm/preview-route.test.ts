import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ADMIN_SESSION_COOKIE_NAME,
  createAdminSessionToken,
} from '@/lib/auth/admin';

const {
  generatePortfolioWithLlmMock,
  validatePortfolioCandidateMock,
  cachePreviewMarketDataMock,
} = vi.hoisted(() => ({
  generatePortfolioWithLlmMock: vi.fn(),
  validatePortfolioCandidateMock: vi.fn(),
  cachePreviewMarketDataMock: vi.fn(),
}));

vi.mock('@/db', () => ({
  getDb: () => ({}),
}));

vi.mock('@/lib/llm/router', async () => {
  const actual = await vi.importActual<typeof import('@/lib/llm/router')>(
    '@/lib/llm/router'
  );
  return {
    ...actual,
    generatePortfolioWithLlm: generatePortfolioWithLlmMock,
  };
});

vi.mock('@/lib/portfolios/validator', () => ({
  validatePortfolioCandidate: validatePortfolioCandidateMock,
}));

vi.mock('@/lib/portfolios/service', () => ({
  cachePreviewMarketData: cachePreviewMarketDataMock,
}));

import { POST, maxDuration } from '@/app/api/portfolios/preview/route';
import { LLM_TIMEOUT_ERROR_MESSAGE, LlmTimeoutError } from '@/lib/llm/router';

describe('POST /api/portfolios/preview', () => {
  const originalEnv = { ...process.env };
  let validAdminCookie = '';

  beforeEach(async () => {
    vi.clearAllMocks();
    process.env.ADMIN_PASSWORD = 'test-admin-password';
    delete process.env.ADMIN_SESSION_SECRET;
    validAdminCookie = `${ADMIN_SESSION_COOKIE_NAME}=${await createAdminSessionToken()}`;
    generatePortfolioWithLlmMock.mockResolvedValue({
      title: 'Debt-Free Smallcaps',
      holdings: [
        {
          symbol: 'CDSL',
          weight_pct: 100,
          rationale: 'Debt-free monopoly depository.',
        },
      ],
      modelId: 'gemini-4-hydrogen',
      modelProvider: 'google',
      apiModelUsed: 'gemini-4-hydrogen',
      webSearchEnabled: false,
      generationMode: 'api_web_search',
      conciseRationaleEnforced: true,
      attempts: 1,
    });
    validatePortfolioCandidateMock.mockResolvedValue({
      title: 'Debt-Free Smallcaps',
      prompt_text: 'Select 20 Nifty Smallcap 250 companies.',
      model_id: 'gemini-4-hydrogen',
      model_provider: 'google',
      web_search_enabled: false,
      generation_mode: 'api_web_search',
      benchmark_symbol: '^CRSLDX',
      benchmark_entry_price: 24000,
      t0_price_date: '2026-12-14',
      initial_capital: 1_000_000,
      requested_count: 1,
      max_weight_pct: 100,
      stale_warning: null,
      valid_holdings: [],
      rejected_symbols: [],
      weight_validation: { valid: true, sumPct: 100, errors: [] },
      raw_valid_weight_sum: 100,
      auto_normalized: false,
      can_lock: true,
      blocking_errors: [],
      fetched_bars: [],
    });
    cachePreviewMarketDataMock.mockResolvedValue(undefined);
  });

  it('exports Vercel Fluid Compute maxDuration=300 and propagates web_search_enabled=false to the router', async () => {
    expect(maxDuration).toBe(300);

    const req = new NextRequest('http://localhost:3000/api/portfolios/preview', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: validAdminCookie,
      },
      body: JSON.stringify({
        mode: 'api',
        prompt_text: 'Select 20 Nifty Smallcap 250 companies.',
        models: ['gemini-4-hydrogen'],
        providers: { 'gemini-4-hydrogen': 'google' },
        api_models: { 'gemini-4-hydrogen': 'gemini-4-hydrogen' },
        web_search_enabled: false,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(generatePortfolioWithLlmMock).toHaveBeenCalledTimes(1);
    expect(generatePortfolioWithLlmMock).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: 'gemini-4-hydrogen',
        webSearchEnabled: false,
      })
    );
    expect(validatePortfolioCandidateMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        web_search_enabled: false,
      }),
      expect.objectContaining({
        onProgress: expect.any(Function),
      })
    );
  });

  it('surfaces actionable timeout error message when router times out at 210s', async () => {
    generatePortfolioWithLlmMock.mockRejectedValueOnce(new LlmTimeoutError());

    const req = new NextRequest('http://localhost:3000/api/portfolios/preview', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: validAdminCookie,
      },
      body: JSON.stringify({
        mode: 'api',
        prompt_text: 'Select 20 Nifty Smallcap 250 companies.',
        models: ['gemini-4-hydrogen'],
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      previews: Array<{ model_id: string; status: string; error?: string }>;
    };
    expect(body.previews).toEqual([
      {
        model_id: 'gemini-4-hydrogen',
        status: 'error',
        error: LLM_TIMEOUT_ERROR_MESSAGE,
      },
    ]);
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });
});
