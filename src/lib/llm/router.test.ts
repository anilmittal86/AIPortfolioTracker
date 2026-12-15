import { describe, expect, it, vi } from 'vitest';
import {
  LLM_REQUEST_TIMEOUT_MS,
  LLM_TIMEOUT_ERROR_MESSAGE,
  LlmTimeoutError,
  LlmTruncatedError,
  buildSystemPrompt,
  collectGoogleStreamText,
  collectOpenAiStreamText,
  detectRequestedStockCount,
  extractAnthropicMessageText,
  formatProviderErrorMessage,
  generatePortfolioWithLlm,
  generateReplacementHoldingsWithLlm,
  parseAndValidateLlmJson,
  type ProviderCallInput,
} from './router';

describe('LLM Router, Streaming & Fast JSON Repair', () => {
  it('uses a 180s request timeout ceiling and tight rationale caps (<=12 words for >=15 stocks, <=18 otherwise)', async () => {
    expect(LLM_REQUEST_TIMEOUT_MS).toBe(180_000);
    expect(
      detectRequestedStockCount(
        'Find 100 companies out of Nifty 500 which have the highest FII buying.'
      )
    ).toBe(100);

    const calls: ProviderCallInput[] = [];
    const mockCaller = vi.fn(async (input: ProviderCallInput) => {
      calls.push(input);
      return JSON.stringify({
        title: '10 Smallcap Leaders',
        holdings: [
          {
            symbol: 'CDSL',
            weight_pct: 50,
            rationale:
              'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty',
          },
          {
            symbol: 'MCX',
            weight_pct: 50,
            rationale: 'Monopoly commodity exchange with strong cash flow.',
          },
        ],
      });
    });

    const smallRes = await generatePortfolioWithLlm(
      {
        promptText: 'Find 10 Indian smallcap companies with strong ROE.',
        modelId: 'gemini-4-hydrogen',
        webSearchEnabled: true,
      },
      mockCaller
    );

    expect(calls[0].systemPrompt).toContain('<= 18 words maximum');
    expect(smallRes.conciseRationaleEnforced).toBe(true);
    expect(smallRes.holdings[0].rationale.split(/\s+/).length).toBeLessThanOrEqual(
      18
    );
  });

  it('triggers a fast webSearchEnabled:false repair pass instead of re-running web search on malformed JSON', async () => {
    const calls: ProviderCallInput[] = [];
    const malformedOutput =
      'Sure, here is the response: { "title": "broken", malformed json missing closing';
    const mockCaller = vi.fn(async (input: ProviderCallInput) => {
      calls.push(input);
      if (calls.length === 1) {
        return malformedOutput;
      }
      return `\`\`\`json
{
  "title": "FII Accumulation Basket",
  "holdings": [
    {
      "symbol": "TCS.NS",
      "weight_pct": 50,
      "rationale": "One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen"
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
    expect(result.webSearchEnabled).toBe(true);
    expect(result.generationMode).toBe('api_web_search');
    expect(result.apiModelUsed).toBe('anthropic/claude-sonnet-4:online');
    expect(calls[0].webSearchEnabled).toBe(true);
    expect(calls[0].systemPrompt).toContain('<= 12 words maximum');
    expect(calls[1].webSearchEnabled).toBe(false);
    expect(calls[1].userPrompt).toContain(malformedOutput);
    expect(result.holdings[0].symbol).toBe('TCS');
    expect(
      result.holdings[0].rationale.split(/\s+/).length
    ).toBeLessThanOrEqual(12);
  });

  it('fails fast on timeout errors without re-invoking the provider', async () => {
    const mockCaller = vi.fn(async () => {
      const abortErr = new Error('The operation was aborted due to timeout');
      abortErr.name = 'TimeoutError';
      throw abortErr;
    });

    await expect(
      generatePortfolioWithLlm(
        {
          promptText: 'Find 20 Nifty Smallcap 250 companies with low debt.',
          modelId: 'gemini-4-hydrogen',
          webSearchEnabled: true,
          maxRetries: 2,
        },
        mockCaller
      )
    ).rejects.toThrowError(LLM_TIMEOUT_ERROR_MESSAGE);

    expect(mockCaller).toHaveBeenCalledTimes(1);
  });

  it('assembles streamed chunks cleanly while skipping thought parts and parses valid JSON', async () => {
    async function* fakeGoogleStream() {
      yield {
        candidates: [
          {
            content: {
              parts: [{ text: 'Analyzing NSE smallcaps...', thought: true }],
            },
          },
        ],
      };
      yield {
        candidates: [
          {
            content: {
              parts: [{ text: '```json\n{"title":"Quality Smallcaps",' }],
            },
          },
        ],
      };
      yield {
        candidates: [
          {
            content: {
              parts: [
                {
                  text: '"holdings":[{"symbol":"CDSL.NS","weight_pct":100,"rationale":"Net cash depository leader."}]}\n```',
                },
              ],
            },
            finishReason: 'STOP',
          },
        ],
      };
    }

    const googleAssembled = await collectGoogleStreamText(fakeGoogleStream());
    expect(googleAssembled.truncated).toBe(false);
    expect(googleAssembled.finishReason).toBe('STOP');
    const parsed = parseAndValidateLlmJson(googleAssembled.text, 12);
    expect(parsed.title).toBe('Quality Smallcaps');
    expect(parsed.holdings[0].symbol).toBe('CDSL');

    async function* fakeOpenAiStream() {
      yield {
        choices: [{ delta: { content: '{"title":"Partial",' }, finish_reason: null }],
      };
      yield {
        choices: [{ delta: { content: '"holdings":[' }, finish_reason: 'length' }],
      };
    }

    const openAiAssembled = await collectOpenAiStreamText(fakeOpenAiStream());
    expect(openAiAssembled.truncated).toBe(true);
    expect(openAiAssembled.finishReason).toBe('MAX_TOKENS');

    const anthropicAssembled = extractAnthropicMessageText({
      stop_reason: 'max_tokens',
      content: [
        { type: 'server_tool_use' },
        { type: 'text', text: '{"title":"Truncated"' },
      ],
    });
    expect(anthropicAssembled.truncated).toBe(true);
    expect(anthropicAssembled.finishReason).toBe('MAX_TOKENS');
  });

  it('surfaces finishReason === MAX_TOKENS truncation immediately without wasting a web-search or repair retry', async () => {
    const mockCaller = vi.fn(async (input: ProviderCallInput) => {
      input.onMetadata?.({ finishReason: 'MAX_TOKENS', truncated: true });
      return '{"title":"Cut off mid-stream","holdings":[{"symbol":"CDSL"';
    });

    await expect(
      generatePortfolioWithLlm(
        {
          promptText: 'Find 30 midcap companies.',
          modelId: 'gemini-4-hydrogen',
          webSearchEnabled: true,
        },
        mockCaller
      )
    ).rejects.toThrowError(/MAX_TOKENS/);

    expect(mockCaller).toHaveBeenCalledTimes(1);
  });

  it('distinguishes timeout errors, HTTP 429 rate limits, and MAX_TOKENS truncation while redacting secrets', () => {
    const google429 = Object.assign(
      new Error(
        '{"error":{"code":429,"message":"Quota exceeded for key AIzaSy1234567890"}}'
      ),
      { status: 429 }
    );
    expect(formatProviderErrorMessage(google429)).toBe(
      '429 Quota exceeded for key [redacted]'
    );

    const timeoutErr = Object.assign(new Error('The operation timed out'), {
      name: 'TimeoutError',
    });
    expect(formatProviderErrorMessage(timeoutErr)).toBe('Request timed out');
    expect(formatProviderErrorMessage(new LlmTimeoutError())).toBe(
      LLM_TIMEOUT_ERROR_MESSAGE
    );
    expect(formatProviderErrorMessage(new LlmTruncatedError())).toContain(
      'finishReason: MAX_TOKENS'
    );
  });

  it('injects IST date and active-listing guardrail into buildSystemPrompt and excludes existing symbols in generateReplacementHoldingsWithLlm', async () => {
    const prompt = buildSystemPrompt(12, '2026-12-15');
    expect(prompt).toContain(
      'Today is 2026-12-15. Every selected ticker MUST be actively trading on NSE as of today. Strictly exclude delisted, suspended, merged/amalgamated, or old pre-rename tickers. If web search is enabled, verify active listing status before outputting.'
    );

    const mockCaller = vi.fn(async (input: ProviderCallInput) => {
      expect(input.systemPrompt).toContain('JBCHEPHARM, TCS');
      expect(input.systemPrompt).toContain('Select ONLY 1 replacement');
      return JSON.stringify({
        holdings: [
          { symbol: 'JBCHEPHARM', weight_pct: 5, rationale: 'Should be filtered out' },
          {
            symbol: 'torntpharm.ns',
            weight_pct: 5,
            rationale: 'Active specialty pharma leader with strong cash generation.',
          },
        ],
      });
    });

    const rep = await generateReplacementHoldingsWithLlm(
      {
        promptText: 'Select 20 Indian pharma and midcap compounders.',
        modelId: 'gemini-4-hydrogen',
        webSearchEnabled: false,
        missingCount: 1,
        excludeSymbols: ['JBCHEPHARM', 'TCS'],
      },
      mockCaller
    );

    expect(rep.holdings).toHaveLength(1);
    expect(rep.holdings[0].symbol).toBe('TORNTPHARM');
    expect(rep.webSearchEnabled).toBe(false);
  });
});
