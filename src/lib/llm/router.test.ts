import { ThinkingLevel } from '@google/genai';
import { describe, expect, it, vi } from 'vitest';
import {
  LLM_GATEWAY_TIMEOUT_MESSAGE,
  LLM_GOOGLE_MAX_OUTPUT_TOKENS,
  LLM_LOCAL_TIMEOUT_MESSAGE,
  LLM_REPAIR_TIMEOUT_MS,
  LLM_REQUEST_TIMEOUT_MS,
  LLM_TIMEOUT_ERROR_MESSAGE,
  LlmGatewayTimeoutError,
  LlmTimeoutError,
  LlmTruncatedError,
  buildGoogleGenerateConfig,
  buildSystemPrompt,
  collectGoogleStreamText,
  collectOpenAiResponsesStream,
  collectOpenAiStreamText,
  detectRequestedStockCount,
  extractAnthropicMessageText,
  formatProviderErrorMessage,
  generatePortfolioWithLlm,
  generateReplacementHoldingsWithLlm,
  parseAndValidateLlmJson,
  stripTrailingJsonCommas,
  type ProviderCallInput,
  type ProviderTelemetryEvent,
} from './router';

describe('LLM Router, Streaming & Fast JSON Repair', () => {
  it('uses a 210s request timeout ceiling, 35s repair timeout, natural stock-count regex, and tight rationale caps', async () => {
    expect(LLM_REQUEST_TIMEOUT_MS).toBe(210_000);
    expect(LLM_REPAIR_TIMEOUT_MS).toBe(35_000);
    expect(
      detectRequestedStockCount(
        'Find 100 companies out of Nifty 500 which have the highest FII buying.'
      )
    ).toBe(100);
    expect(
      detectRequestedStockCount(
        'Select top 50 high momentum companies from Nifty 500.'
      )
    ).toBe(50);
    expect(detectRequestedStockCount('at least 100 companies')).toBe(100);
    expect(
      detectRequestedStockCount('pick 30 quality smallcap stocks')
    ).toBe(30);
    expect(
      detectRequestedStockCount('Nifty 500 compounders with 15% return over 3 years')
    ).toBeNull();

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

    expect(calls[0].systemPrompt).toContain('<= 22 words maximum');
    expect(smallRes.conciseRationaleEnforced).toBe(true);
    expect(smallRes.holdings[0].rationale.split(/\s+/).length).toBeLessThanOrEqual(
      22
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

    const stages: string[] = [];
    const result = await generatePortfolioWithLlm(
      {
        promptText:
          'Find 100 companies out of Nifty 500 which have the highest FII buying.',
        modelId: 'anthropic/claude-sonnet-4',
        webSearchEnabled: true,
        onStage: (stage) => {
          stages.push(stage);
        },
      },
      mockCaller
    );

    expect(result.attempts).toBe(2);
    expect(result.conciseRationaleEnforced).toBe(true);
    expect(result.webSearchEnabled).toBe(true);
    expect(result.generationMode).toBe('api_web_search');
    expect(result.apiModelUsed).toBe('anthropic/claude-sonnet-4:online');
    expect(calls[0].webSearchEnabled).toBe(true);
    expect(calls[0].disableThinking).toBeUndefined();
    expect(calls[0].systemPrompt).toContain('<= 22 words maximum');
    expect(calls[1].webSearchEnabled).toBe(false);
    expect(calls[1].disableThinking).toBe(true);
    expect(calls[1].timeoutMs).toBe(LLM_REPAIR_TIMEOUT_MS);
    expect(calls[1].userPrompt).toContain(malformedOutput);
    expect(stages).toContain('llm_repair');
    expect(result.holdings[0].symbol).toBe('TCS');
    expect(
      result.holdings[0].rationale.split(/\s+/).length
    ).toBeLessThanOrEqual(22);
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

  it('distinguishes upstream 504 gateway timeouts from local 210s aborts and never auto-retries either', async () => {
    const gatewayErr = Object.assign(new Error('504 GatewayTimeout'), {
      status: 504,
    });
    const deadlineErr = new Error('DEADLINE_EXCEEDED: Upstream request deadline exceeded');
    const localAbortErr = Object.assign(new Error('The operation timed out'), {
      name: 'TimeoutError',
    });

    expect(formatProviderErrorMessage(gatewayErr)).toBe(
      LLM_GATEWAY_TIMEOUT_MESSAGE
    );
    expect(formatProviderErrorMessage(deadlineErr)).toBe(
      LLM_GATEWAY_TIMEOUT_MESSAGE
    );
    expect(formatProviderErrorMessage(localAbortErr)).toBe(
      LLM_LOCAL_TIMEOUT_MESSAGE
    );
    expect(formatProviderErrorMessage(new LlmTimeoutError())).toBe(
      LLM_TIMEOUT_ERROR_MESSAGE
    );

    const google429 = Object.assign(
      new Error(
        '{"error":{"code":429,"message":"Quota exceeded for key AIzaSy1234567890"}}'
      ),
      { status: 429 }
    );
    expect(formatProviderErrorMessage(google429)).toBe(
      '429 Quota exceeded for key [redacted]'
    );
    const doubleWrappedGoogle429 = new Error(
      JSON.stringify({
        error: {
          code: 429,
          message: JSON.stringify(
            {
              error: {
                code: 429,
                message: 'You exceeded your current quota.\nPlease check billing.',
                status: 'RESOURCE_EXHAUSTED',
              },
            },
            null,
            2
          ),
        },
      })
    );
    expect(formatProviderErrorMessage(doubleWrappedGoogle429)).toBe(
      '429 You exceeded your current quota. Please check billing.'
    );
    expect(formatProviderErrorMessage(new LlmTruncatedError())).toContain(
      'finishReason: MAX_TOKENS'
    );

    const mock504Caller = vi.fn(async () => {
      throw gatewayErr;
    });
    await expect(
      generatePortfolioWithLlm(
        {
          promptText: 'Find 30 Nifty Midcap 150 quality stocks.',
          modelId: 'gemini-4-carbon',
          webSearchEnabled: true,
          maxRetries: 2,
        },
        mock504Caller
      )
    ).rejects.toThrowError(LlmGatewayTimeoutError);
    expect(mock504Caller).toHaveBeenCalledTimes(1);
  });

  it('enforces High thinking + includeThoughts:true on Gemini 3/4 (no thinkingBudget, no temperature=0.1), dynamic thinking on Gemini 2.5, and omits thinkingConfig on repair', () => {
    const gem4Config = buildGoogleGenerateConfig({
      provider: 'google',
      apiModel: 'gemini-4-carbon',
      systemPrompt: 'sys',
      userPrompt: 'usr',
      webSearchEnabled: true,
    });

    expect(gem4Config.maxOutputTokens).toBe(LLM_GOOGLE_MAX_OUTPUT_TOKENS);
    expect(gem4Config.temperature).toBeUndefined();
    expect(gem4Config.thinkingConfig).toEqual({
      thinkingLevel: ThinkingLevel.HIGH,
      includeThoughts: true,
    });
    expect(gem4Config.thinkingConfig).not.toHaveProperty('thinkingBudget');
    expect(gem4Config.tools).toEqual([{ googleSearch: {} }]);

    const gem4NoSearch = buildGoogleGenerateConfig({
      provider: 'google',
      apiModel: 'gemini-4-hydrogen',
      systemPrompt: 'sys',
      userPrompt: 'usr',
      webSearchEnabled: false,
    });
    expect(gem4NoSearch.thinkingConfig).toEqual({
      thinkingLevel: ThinkingLevel.HIGH,
      includeThoughts: true,
    });
    expect(gem4NoSearch.responseMimeType).toBe('application/json');

    const gem4Repair = buildGoogleGenerateConfig({
      provider: 'google',
      apiModel: 'gemini-4-hydrogen',
      systemPrompt: 'sys',
      userPrompt: 'usr',
      webSearchEnabled: false,
      disableThinking: true,
    });
    expect(gem4Repair.thinkingConfig).toBeUndefined();
    expect(gem4Repair.responseMimeType).toBe('application/json');

    const gem25Config = buildGoogleGenerateConfig({
      provider: 'google',
      apiModel: 'gemini-2.5-pro',
      systemPrompt: 'sys',
      userPrompt: 'usr',
      webSearchEnabled: true,
    });
    expect(gem25Config.maxOutputTokens).toBe(32768);
    expect(gem25Config.thinkingConfig).toEqual({ includeThoughts: true });
    expect(gem25Config.thinkingConfig).not.toHaveProperty('thinkingLevel');
    expect(gem25Config.thinkingConfig).not.toHaveProperty('thinkingBudget');

    const fallbackConfig = buildGoogleGenerateConfig(
      {
        provider: 'google',
        apiModel: 'gemini-4-carbon',
        systemPrompt: 'sys',
        userPrompt: 'usr',
        webSearchEnabled: true,
      },
      false
    );
    expect(fallbackConfig.thinkingConfig).toBeUndefined();
  });

  it('reports webSearchEnabled:false truthfully for OpenAI endpoints where web search is unsupported', async () => {
    const res = await generatePortfolioWithLlm(
      {
        promptText: 'Find 2 quality Indian IT leaders.',
        modelId: 'gpt-4.1',
        provider: 'openai',
        apiModel: 'gpt-4.1',
        webSearchEnabled: true,
      },
      async (input) => {
        input.onNotice?.(
          'Web search is not supported on this OpenAI endpoint; generated without web search.'
        );
        return JSON.stringify({
          title: 'OpenAI IT Duo',
          holdings: [
            { symbol: 'TCS', weight_pct: 50, rationale: 'Global IT services leader.' },
            { symbol: 'INFY', weight_pct: 50, rationale: 'Strong digital margins.' },
          ],
        });
      }
    );

    expect(res.webSearchEnabled).toBe(false);
    expect(res.note).toMatch(/OpenAI/i);
  });

  it('filters thought:true parts strictly when mixed with JSON parts in the same streamed chunk', async () => {
    async function* mixedStream() {
      yield {
        text: 'SHOULD NOT BE USED WHEN PARTS PRESENT',
        candidates: [
          {
            content: {
              parts: [
                { text: 'Internal thinking block...', thought: true },
                { text: '{"title":"Filtered Stream",' },
              ],
            },
          },
        ],
      };
      yield {
        candidates: [
          {
            content: {
              parts: [
                { text: 'More internal reasoning...', thought: true },
                {
                  text: '"holdings":[{"symbol":"TCS","weight_pct":100,"rationale":"IT services leader."}]}',
                  thought: false,
                },
              ],
            },
            finishReason: 'STOP',
          },
        ],
      };
    }

    const assembled = await collectGoogleStreamText(mixedStream());
    expect(assembled.text).not.toContain('Internal thinking block');
    expect(assembled.text).not.toContain('SHOULD NOT BE USED');
    const parsed = parseAndValidateLlmJson(assembled.text, 12);
    expect(parsed.title).toBe('Filtered Stream');
    expect(parsed.holdings[0].symbol).toBe('TCS');
  });

  it('injects IST date, scoped 2-3 broad searches guardrail without per-ticker lookup, and excludes existing symbols in replacements', async () => {
    const promptWithSearch = buildSystemPrompt(12, '2026-12-15', true);
    expect(promptWithSearch).toContain(
      'Today is 2026-12-15. Every selected ticker MUST be actively trading on NSE as of today. Strictly exclude known delisted, suspended, merged/amalgamated, or old pre-rename tickers.'
    );
    expect(promptWithSearch).toContain(
      'Web search is ENABLED and REQUIRED: you MUST run 2–4 broad live web searches first to gather current market data, recent momentum/earnings/fundamental leaders, and index context as of today before selecting stocks. Do NOT rely solely on training memory. Do NOT run individual per-ticker listing lookup searches (our backend verifies active NSE tickers directly).'
    );
    expect(promptWithSearch).toContain(
      'First write 2–3 concise bullet points summarizing what you found from your live web searches'
    );
    expect(promptWithSearch).not.toContain(
      'If web search is enabled, verify active listing status before outputting.'
    );

    const promptNoSearch = buildSystemPrompt(12, '2026-12-15', false);
    expect(promptNoSearch).toContain('Today is 2026-12-15.');
    expect(promptNoSearch).toContain('Return ONLY raw JSON');
    expect(promptNoSearch).not.toContain('Web search is ENABLED and REQUIRED');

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

  it('collects thought chunk counts, grounding queries, OpenAI Responses web search events, and cleans trailing JSON commas deterministically', async () => {
    expect(
      stripTrailingJsonCommas('{"a": 1, "b": ["x, ]",],}')
    ).toBe('{"a": 1, "b": ["x, ]"]}');

    const googleEvents: ProviderTelemetryEvent[] = [];
    async function* googleGroundedStream() {
      yield {
        candidates: [
          {
            content: {
              parts: [{ text: 'hidden reasoning', thought: true }],
            },
            groundingMetadata: {
              webSearchQueries: ['nifty smallcap 250 low debt high ROE 2026'],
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
                  text: '{"title":"Clean Trailing","holdings":[{"symbol":"CDSL","weight_pct":100,"rationale":"Depository.",},],}',
                },
              ],
            },
            finishReason: 'STOP',
          },
        ],
      };
    }

    const gOut = await collectGoogleStreamText(googleGroundedStream(), (e) =>
      googleEvents.push(e)
    );
    expect(gOut.searchQueries).toEqual([
      'nifty smallcap 250 low debt high ROE 2026',
    ]);
    expect(
      googleEvents.filter((e) => e.type === 'chunk' && e.isThought)
    ).toHaveLength(1);
    expect(gOut.text).not.toContain('hidden reasoning');
    expect(parseAndValidateLlmJson(gOut.text, 12).holdings[0].symbol).toBe(
      'CDSL'
    );

    const openAiEvents: ProviderTelemetryEvent[] = [];
    async function* responsesStream() {
      yield { type: 'response.reasoning_summary_text.delta', delta: 'thinking...' };
      yield { type: 'response.web_search_call.searching' };
      yield {
        type: 'response.output_item.done',
        item: {
          type: 'web_search_call',
          action: { type: 'search', query: 'best nifty 500 momentum stocks 2026' },
        },
      };
      yield {
        type: 'response.output_text.delta',
        delta: '{"title":"OpenAI Responses","holdings":[{"symbol":"TCS","weight_pct":100,"rationale":"IT leader."}]}',
      };
      yield { type: 'response.completed', response: { status: 'completed' } };
    }

    const oOut = await collectOpenAiResponsesStream(responsesStream(), (e) =>
      openAiEvents.push(e)
    );
    expect(oOut.actualWebSearchUsed).toBe(true);
    expect(oOut.searchQueries).toEqual(['best nifty 500 momentum stocks 2026']);
    expect(oOut.finishReason).toBe('STOP');
    expect(
      openAiEvents.filter((e) => e.type === 'chunk' && e.isThought)
    ).toHaveLength(1);
    expect(parseAndValidateLlmJson(oOut.text, 22).title).toBe(
      'OpenAI Responses'
    );
  });

  it('parses optional dossier rationale fields safely, enforces URL grounding, strips overlapping exclusions, and caps lengths', () => {
    // 1. Backward compatible when all new optional fields are omitted
    const minimal = parseAndValidateLlmJson(
      JSON.stringify({
        title: 'Minimal Legacy Output',
        holdings: [
          {
            symbol: 'INFY',
            weight_pct: 100,
            rationale: 'Consistent cash conversion and enterprise deal pipeline.',
          },
        ],
      })
    );
    expect(minimal.excluded_candidates).toBeUndefined();
    expect(minimal.limitations).toBeUndefined();
    expect(minimal.holdings[0].weight_rationale).toBeUndefined();
    expect(minimal.holdings[0].source_urls).toEqual([]);

    // 2. Grounding, non-HTTP, bare-domain, overlap stripping, and length caps
    const allowedSources = [
      { url: 'https://ebitta.com/reports/momentum-2026' },
      { url: 'https://flashfinance.news/india/auto-leaders' },
      { url: 'https://quantsapp.com/' },
    ];
    const richRaw = JSON.stringify({
      title: 'Grounded Momentum Basket',
      excluded_candidates: [
        { symbol: 'forcemot.ns', reason: 'Should be dropped — already selected.' },
        { symbol: 'CUPID', reason: 'High volatility and ' + 'x'.repeat(200) },
        { symbol: 'cupid', reason: 'Duplicate excluded ticker.' },
        { symbol: 'APLLTD', reason: 'Weak 3M relative strength.' },
      ],
      limitations: [
        'Hit 4-search limit; ' + 'y'.repeat(220),
        'Qualitative moat check only.',
        'Third limit.',
        'Fourth limit.',
        'Fifth limit should be capped.',
      ],
      holdings: [
        {
          symbol: 'FORCEMOT',
          weight_pct: 100,
          rationale:
            'Strong volume expansion and earnings momentum driven by defense and commercial vehicle exports across key domestic segments.',
          weight_rationale: '7% cap — ' + 'w'.repeat(180),
          source_urls: [
            'https://evil.example/ungrounded',
            'javascript:alert(1)',
            'https://quantsapp.com',
            'https://ebitta.com/reports/momentum-2026',
            'https://flashfinance.news/india/auto-leaders/',
            'https://ebitta.com/reports/momentum-2026#frag',
          ],
        },
      ],
    });

    const parsed = parseAndValidateLlmJson(richRaw, 22, allowedSources);
    expect(parsed.holdings[0].source_urls).toEqual([
      'https://ebitta.com/reports/momentum-2026',
      'https://flashfinance.news/india/auto-leaders',
    ]);
    expect(parsed.holdings[0].weight_rationale!.length).toBeLessThanOrEqual(140);
    expect(parsed.excluded_candidates).toHaveLength(2);
    expect(parsed.excluded_candidates!.map((c) => c.symbol)).toEqual([
      'CUPID',
      'APLLTD',
    ]);
    expect(parsed.excluded_candidates![0].reason.length).toBeLessThanOrEqual(160);
    expect(parsed.limitations).toHaveLength(4);
    expect(parsed.limitations![0].length).toBeLessThanOrEqual(200);
  });

  it('enforces non-overlap and top-tier sizing consistency rules in Stage 1 prompt and nulls duplicate weight_rationale', () => {
    const prompt = buildSystemPrompt(22, '2027-01-01', true);
    expect(prompt).toContain(
      'Do NOT mention portfolio weight, position size, tier, or caps in rationale.'
    );
    expect(prompt).toContain('Top/maximum weight tier stocks:');
    expect(prompt).toContain('Mid/lower weight tier stocks:');
    expect(prompt).toContain(
      'do NOT claim risk, valuation, or cyclicality "limited", "capped", or "restrained" sizing on a max-weight stock'
    );

    const parsed = parseAndValidateLlmJson(
      JSON.stringify({
        title: 'Duplicate Suppression Check',
        holdings: [
          {
            symbol: 'HAL',
            weight_pct: 60,
            rationale: 'Monopoly defense order book and strong cash flows.',
            weight_rationale:
              '  monopoly defense order book, and strong cash flows! ',
          },
          {
            symbol: 'BEL',
            weight_pct: 40,
            rationale: 'Radar electronics moat with rising export share.',
            weight_rationale: '   ',
          },
        ],
      }),
      22
    );
    expect(parsed.holdings[0].weight_rationale).toBeNull();
    expect(parsed.holdings[1].weight_rationale).toBeNull();
  });

  it('strips index-constituent CSVs from holdings[].source_urls while preserving stock-specific screener URLs and prompt rule', () => {
    const prompt = buildSystemPrompt(22, '2027-01-01', true);
    expect(prompt).toContain('ind_*list.csv');
    expect(prompt).toContain(
      'Attach a URL to a holding ONLY when that source contains stock-specific financial metrics'
    );

    const capturedSources = [
      {
        url: 'https://nsearchives.nseindia.com/content/indices/ind_niftysmallcap250list.csv',
        title: 'ind_niftysmallcap250list.csv',
        excerpt: 'Company Name,Industry,Symbol,Series,ISIN Code',
      },
      {
        url: 'https://univest.in/stocks/fincables-momentum-analysis',
        title: 'FINCABLES Momentum Analysis',
        excerpt: 'Finolex Cables earnings beat and volume expansion.',
      },
    ];

    const parsed = parseAndValidateLlmJson(
      JSON.stringify({
        title: 'Smallcap Momentum',
        holdings: [
          {
            symbol: 'FINCABLES',
            weight_pct: 100,
            rationale:
              'Strong cables volume expansion, healthy balance sheet, and expanding margin trajectory.',
            source_urls: [
              'https://nsearchives.nseindia.com/content/indices/ind_niftysmallcap250list.csv',
              'https://univest.in/stocks/fincables-momentum-analysis',
            ],
          },
        ],
      }),
      22,
      capturedSources
    );

    expect(parsed.holdings[0].source_urls).toEqual([
      'https://univest.in/stocks/fincables-momentum-analysis',
    ]);
    // Top-level capturedSources array remains untouched for universe verification
    expect(capturedSources).toHaveLength(2);
  });

  it('injects AUTHORITATIVE INDEX UNIVERSE roster and anti-CSV-search instruction only when allowedUniverse is provided', () => {
    const withoutUniverse = buildSystemPrompt(22, '2027-01-02', true, 'IN', null);
    expect(withoutUniverse).not.toContain('AUTHORITATIVE INDEX UNIVERSE');
    expect(withoutUniverse).not.toContain('do NOT waste web searches looking up index constituent CSVs');

    const withUniverse = buildSystemPrompt(22, '2027-01-02', true, 'IN', {
      indexKey: 'NIFTY_SMALLCAP_250',
      indexLabel: 'Nifty Smallcap 250',
      symbols: ['ACE', 'ACUTAAS', 'CDSL'],
    });
    expect(withUniverse).toContain(
      'AUTHORITATIVE INDEX UNIVERSE: Nifty Smallcap 250 (3 verified constituents)'
    );
    expect(withUniverse).toContain('ACE, ACUTAAS, CDSL');
    expect(withUniverse).toContain(
      'Every ticker in `holdings` MUST match a symbol verbatim from the list above.'
    );
    expect(withUniverse).toContain(
      'do NOT waste web searches looking up index constituent CSVs'
    );
  });
});
