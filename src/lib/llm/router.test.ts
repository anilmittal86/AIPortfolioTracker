import { describe, expect, it, vi } from 'vitest';
import {
  detectRequestedStockCount,
  formatProviderErrorMessage,
  generatePortfolioWithLlm,
  type ProviderCallInput,
} from './router';

describe('LLM Router & Structured JSON Extraction', () => {
  it('detects 50+ stock prompts, enforces <=15-word rationales, enables web search, and retries malformed JSON', async () => {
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
        modelId: 'anthropic/claude-sonnet-4',
        webSearchEnabled: true,
      },
      mockCaller
    );

    expect(result.attempts).toBe(2);
    expect(result.conciseRationaleEnforced).toBe(true);
    expect(result.generationMode).toBe('api_web_search');
    expect(result.apiModelUsed).toBe('anthropic/claude-sonnet-4:online');
    expect(result.holdings[0].symbol).toBe('TCS');
    expect(result.holdings[0].rationale.split(/\s+/).length).toBeLessThanOrEqual(
      15
    );
    expect(calls[0].systemPrompt).toContain('<= 15 words maximum');
  });

  it('formats nested JSON provider errors, HTTP statuses, timeouts, and redacts API keys', () => {
    const google429 = Object.assign(
      new Error('{"error":{"code":429,"message":"Quota exceeded for key AIzaSy1234567890"}}'),
      { status: 429 }
    );
    expect(formatProviderErrorMessage(google429)).toBe(
      '429 Quota exceeded for key [redacted]'
    );

    const timeoutErr = Object.assign(new Error('The operation timed out'), {
      name: 'TimeoutError',
    });
    expect(formatProviderErrorMessage(timeoutErr)).toBe('Request timed out');
  });
});
