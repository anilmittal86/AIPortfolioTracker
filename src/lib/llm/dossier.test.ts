import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import {
  DOSSIER_ROLLOUT_DATE,
  PortfolioDossier,
} from '@/components/portfolio-dossier';
import {
  GET as getMarketCapSettings,
  PATCH as patchMarketCapSettings,
} from '@/app/api/admin/settings/market-cap/route';
import { POST as postMetadataSync } from '@/app/api/admin/metadata/sync/route';
import { POST as postAmfiUpload } from '@/app/api/admin/metadata/amfi-upload/route';
import {
  extractGoogleGroundingSources,
  extractOpenRouterAnnotations,
  parseOpenRouterReasoningDetails,
  sanitizeDisplayUrl,
} from './dossier';
import {
  collectGoogleStreamText,
  collectOpenAiStreamText,
  parseAndValidateLlmJson,
} from './router';

describe('LLM dossier parsing, fallback UI, and admin auth guards', () => {
  it('parses OpenRouter reasoning_details prioritizing raw text, supporting summary, and skipping encrypted blobs', () => {
    expect(
      parseOpenRouterReasoningDetails([
        { type: 'reasoning.encrypted', data: 'SUPER_SECRET_ENCRYPTED_BLOB' },
        { type: 'reasoning.summary', summary: 'Checked valuations.' },
      ])
    ).toEqual({
      reasoningTrace: 'Checked valuations.',
      reasoningType: 'summary',
    });

    expect(
      parseOpenRouterReasoningDetails([
        { type: 'reasoning.encrypted', data: 'BLOB' },
        { type: 'reasoning.summary', summary: 'Summary part.' },
        { type: 'reasoning.text', text: 'Step 1: screened ROE > 18%.' },
      ])
    ).toEqual({
      reasoningTrace: 'Step 1: screened ROE > 18%.',
      reasoningType: 'raw',
    });

    expect(
      parseOpenRouterReasoningDetails([
        { type: 'reasoning.encrypted', data: 'ONLY_ENCRYPTED' },
      ])
    ).toEqual({
      reasoningTrace: null,
      reasoningType: null,
    });

    // Preserves paragraph boundaries across distinct index blocks while joining chunks within the same block
    expect(
      parseOpenRouterReasoningDetails([
        { type: 'reasoning.summary', index: 0, summary: 'Step 1: ' },
        { type: 'reasoning.summary', index: 0, summary: 'screened ROE.' },
        { type: 'reasoning.summary', index: 1, summary: 'Step 2: verified debt ratios.' },
      ])
    ).toEqual({
      reasoningTrace: 'Step 1: screened ROE.\n\nStep 2: verified debt ratios.',
      reasoningType: 'summary',
    });
  });

  it('extracts OpenRouter url_citation annotations including uncited:true and deduplicates URLs upgrading cited status', () => {
    const sources = extractOpenRouterAnnotations([
      {
        type: 'url_citation',
        url_citation: {
          url: 'https://www.screener.in/company/CDSL/',
          title: 'CDSL Screener',
          content: 'ROCE 48%',
          uncited: true,
        },
      },
      {
        type: 'url_citation',
        url_citation: {
          url: 'https://www.screener.in/company/CDSL',
          title: 'CDSL Screener',
          uncited: false,
        },
      },
      {
        type: 'url_citation',
        url: 'https://www.nseindia.com/report',
        title: 'NSE Report',
        uncited: true,
      },
      {
        type: 'url_citation',
        url_citation: { url: 'javascript:alert(1)', title: 'Bad URL' },
      },
    ]);

    expect(sources).toHaveLength(2);
    expect(sources[0]).toMatchObject({
      url: 'https://www.screener.in/company/CDSL',
      domain: 'screener.in',
      cited: true,
      excerpt: 'ROCE 48%',
    });
    expect(sources[1]).toMatchObject({
      url: 'https://www.nseindia.com/report',
      domain: 'nseindia.com',
      cited: false,
    });
    expect(sanitizeDisplayUrl('javascript:alert(1)')).toBeNull();
  });

  it('separates Gemini thought parts and grounding citations without contaminating JSON parsing', async () => {
    async function* fakeGeminiStream() {
      yield {
        candidates: [
          {
            content: {
              parts: [
                { text: 'Checking Nifty 500 Q3 earnings momentum...', thought: true },
                { text: '```json\n{"title":"Momentum 1",', thought: false },
              ],
            },
            groundingMetadata: {
              webSearchQueries: ['nifty 500 momentum leaders 2026'],
              groundingChunks: [
                {
                  web: {
                    uri: 'https://www.moneycontrol.com/markets/indian-indices/',
                    title: 'Moneycontrol Markets',
                  },
                },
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
                {
                  text: '"methodology_notes":["Filtered D/E < 0.5","Focused on earnings momentum"],"holdings":[{"symbol":"TCS","weight_pct":100,"rationale":"Consistent cash flow."}]}\n```',
                },
              ],
            },
            finishReason: 'STOP',
          },
        ],
      };
    }

    const assembled = await collectGoogleStreamText(fakeGeminiStream());
    expect(assembled.thoughtText).toBe(
      'Checking Nifty 500 Q3 earnings momentum...'
    );
    expect(assembled.text).not.toContain('Checking Nifty 500');
    expect(assembled.citedSources).toHaveLength(1);
    expect(assembled.citedSources[0]).toMatchObject({
      domain: 'moneycontrol.com',
      cited: true,
    });

    const parsed = parseAndValidateLlmJson(assembled.text, 12);
    expect(parsed.methodology_notes).toEqual([
      'Filtered D/E < 0.5',
      'Focused on earnings momentum',
    ]);
    expect(parsed.holdings[0].symbol).toBe('TCS');

    const extracted = extractGoogleGroundingSources({
      webSearchQueries: ['nifty 500', 'nifty 500'],
      groundingChunks: [
        { web: { uri: 'https://www.bseindia.com/', title: 'BSE' } },
        {
          web: {
            uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQ_FAKE',
            title: 'screener.in',
          },
        },
      ],
    });
    expect(extracted.queries).toEqual(['nifty 500']);
    expect(extracted.sources).toHaveLength(2);
    expect(extracted.sources[1].domain).toBe('screener.in');
  });

  it('captures OpenRouter streaming reasoning_details and annotations cleanly', async () => {
    async function* fakeOpenRouterStream() {
      yield {
        choices: [
          {
            delta: {
              reasoning_details: [
                { type: 'reasoning.encrypted', data: 'ENCRYPTED_DATA' },
                { type: 'reasoning.summary', summary: 'Evaluated midcaps.' },
              ],
            },
          },
        ],
      };
      yield {
        choices: [
          {
            delta: {
              content: '{"title":"OR Test","holdings":[{"symbol":"CDSL","weight_pct":100,"rationale":"Depository."}]}',
              annotations: [
                {
                  type: 'url_citation',
                  url_citation: {
                    url: 'https://www.valueresearchonline.com/stocks/cdsl',
                    title: 'Value Research',
                    uncited: true,
                  },
                },
              ],
            },
            finish_reason: 'stop',
          },
        ],
      };
    }

    const out = await collectOpenAiStreamText(fakeOpenRouterStream());
    expect(out.reasoningTrace).toBe('Evaluated midcaps.');
    expect(out.reasoningType).toBe('summary');
    expect(out.citedSources).toEqual([
      {
        url: 'https://www.valueresearchonline.com/stocks/cdsl',
        title: 'Value Research',
        domain: 'valueresearchonline.com',
        cited: false,
      },
    ]);
  });

  it('renders accurate fallback copy for legacy, post-rollout, and manual imports plus full-width sources when no left column exists', () => {
    const legacyHtml = renderToStaticMarkup(
      React.createElement(PortfolioDossier, {
        methodologyNotes: null,
        reasoningTrace: null,
        reasoningType: null,
        citedSources: null,
        searchQueries: null,
        createdAt: '2026-12-20T10:00:00.000Z',
        generationMode: 'api_web_search',
      })
    );
    expect(legacyHtml).toContain('dossier-legacy-fallback');
    expect(legacyHtml).toContain(
      `Selection reasoning traces and consulted source logs are recorded for portfolios locked after ${DOSSIER_ROLLOUT_DATE}.`
    );
    expect(legacyHtml).not.toContain('<section');

    const postRolloutHtml = renderToStaticMarkup(
      React.createElement(PortfolioDossier, {
        methodologyNotes: null,
        reasoningTrace: null,
        reasoningType: null,
        citedSources: null,
        searchQueries: null,
        createdAt: '2027-01-05T10:00:00.000Z',
        generationMode: 'api_web_search',
      })
    );
    expect(postRolloutHtml).toContain(
      'No reasoning trace or web sources were recorded for this portfolio.'
    );

    const manualHtml = renderToStaticMarkup(
      React.createElement(PortfolioDossier, {
        methodologyNotes: null,
        reasoningTrace: null,
        reasoningType: null,
        citedSources: null,
        searchQueries: null,
        createdAt: '2027-01-05T10:00:00.000Z',
        generationMode: 'manual_import',
      })
    );
    expect(manualHtml).toContain(
      'Manually imported portfolio — no AI reasoning trace recorded.'
    );

    const sourcesOnlyHtml = renderToStaticMarkup(
      React.createElement(PortfolioDossier, {
        methodologyNotes: null,
        reasoningTrace: null,
        reasoningType: null,
        citedSources: [
          {
            url: 'https://www.screener.in/company/TCS',
            title: 'TCS',
            domain: 'screener.in',
            cited: true,
          },
        ],
        searchQueries: null,
      })
    );
    expect(sourcesOnlyHtml).toContain('lg:col-span-12');
    expect(sourcesOnlyHtml).not.toContain('lg:col-span-7');
  });

  it('returns 401 on new admin metadata & settings API routes when unauthenticated', async () => {
    const prevPwd = process.env.ADMIN_PASSWORD;
    process.env.ADMIN_PASSWORD = 'test-secret-password-2026';
    try {
      const r1 = await getMarketCapSettings(
        new NextRequest('http://localhost/api/admin/settings/market-cap')
      );
      expect(r1.status).toBe(401);

      const r2 = await patchMarketCapSettings(
        new NextRequest('http://localhost/api/admin/settings/market-cap', {
          method: 'PATCH',
          body: JSON.stringify({
            large_cap_cutoff_cr: 100000,
            mid_cap_cutoff_cr: 30000,
            cutoffs_label: 'Test',
          }),
        })
      );
      expect(r2.status).toBe(401);

      const r3 = await postMetadataSync(
        new NextRequest('http://localhost/api/admin/metadata/sync', {
          method: 'POST',
          body: JSON.stringify({}),
        })
      );
      expect(r3.status).toBe(401);

      const r4 = await postAmfiUpload(
        new NextRequest('http://localhost/api/admin/metadata/amfi-upload', {
          method: 'POST',
        })
      );
      expect(r4.status).toBe(401);
    } finally {
      if (prevPwd === undefined) delete process.env.ADMIN_PASSWORD;
      else process.env.ADMIN_PASSWORD = prevPwd;
    }
  });
});
