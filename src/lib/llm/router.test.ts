import { describe, expect, it, vi } from 'vitest';
import {
  detectRequestedStockCount,
  generatePortfolioWithLlm,
  type ProviderCallInput,
} from './router';

describe('LLM Router & Structured JSON Extraction', () => {
  it('detects 50+ stock prompts, enforces <=15-word rationales, and retries malformed JSON automatically', async () => {
    expect(
      detectRequestedStockCount(
        'Find 100 companies out of Nifty 500 which have the highest FII buying.'
      )
    ).toBe(100);

    const calls: ProviderCallInput[] = [];
    const mockCaller = vi.fn(async (input: ProviderCallInput) => {
      calls.push(input);
      if (calls.length === 1) {
        return 'Sure, here is the response: { malformed json missing closing';
      }
      return `\`\`\`json
{
  "title": "FII Accumulation Basket",
  "holdings": [
    {
      "symbol": "TCS.NS",
      "weight_pct": 50,
      "rationale": "One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen"
    },
    {
      "symbol": "INFY",
      "weight_pct": 50,
      "rationale": "Strong institutional accumulation."
    }
  ]
}
\`\`\``;
    });

    const result = await generatePortfolioWithLlm(
      {
        promptText:
          'Find 100 companies out of Nifty 500 which have the highest FII buying.',
        targetUniverse: 'NIFTY 500',
        modelId: 'anthropic/claude-sonnet-4',
        webSearchEnabled: true,
      },
      mockCaller
    );

    expect(result.attempts).toBe(2);
    expect(result.conciseRationaleEnforced).toBe(true);
    expect(result.apiModelUsed).toBe('anthropic/claude-sonnet-4:online');
    expect(result.holdings[0].symbol).toBe('TCS');
    expect(result.holdings[0].rationale.split(/\s+/).length).toBeLessThanOrEqual(
      15
    );
    expect(calls[0].systemPrompt).toContain('<= 15 words maximum');
  });

  it('supports grounded screener CSV mode with SHA-256 dataset hash', async () => {
    const mockCaller = vi.fn(async (input: ProviderCallInput) => {
      expect(input.userPrompt).toContain('Grounded Screener Dataset');
      expect(input.userPrompt).toContain('CDSL');
      return JSON.stringify({
        title: 'Grounded Smallcap 2',
        holdings: [
          { symbol: 'CDSL', weight_pct: 60, rationale: 'High ROCE.' },
          { symbol: 'MCX', weight_pct: 40, rationale: 'Strong cash.' },
        ],
      });
    });

    const csv = 'Symbol,ROE\nCDSL,28.5\nMCX,24.1\n';
    const result = await generatePortfolioWithLlm(
      {
        promptText: 'Pick 2 high ROCE stocks from attached screener.',
        targetUniverse: 'NIFTY SMALLCAP 250',
        modelId: 'gemini-4-neon',
        webSearchEnabled: false,
        screenerCsvText: csv,
      },
      mockCaller
    );

    expect(result.generationMode).toBe('api_grounded_csv');
    expect(result.screenerDatasetHash).toMatch(/^[a-f0-9]{64}$/);
    expect(result.webSearchEnabled).toBe(false);
  });
});
