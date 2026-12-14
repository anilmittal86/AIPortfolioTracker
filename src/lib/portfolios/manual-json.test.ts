import { describe, expect, it } from 'vitest';
import { parseManualPortfolioJson } from './manual-json';

describe('parseManualPortfolioJson', () => {
  it('parses fenced JSON arrays, trailing commas, and common ticker/weight aliases cleanly', () => {
    const input = `\`\`\`json
[
  {
    "symbol": "UNOMINDA.NS",
    "weight_pct": 3.50,
    "rationale": "Low-leverage auto component leader."
  },
  {
    "ticker": "CDSL",
    "weight": "6.5%",
    "reason": "Monopoly depository."
  },
]
\`\`\``;

    const parsed = parseManualPortfolioJson(input);
    expect(parsed.holdings).toHaveLength(2);
    expect(parsed.holdings[0].symbol).toBe('UNOMINDA');
    expect(parsed.holdings[0].weight_pct).toBe(3.5);
    expect(parsed.holdings[1].symbol).toBe('CDSL');
    expect(parsed.holdings[1].weight_pct).toBe(6.5);
    expect(parsed.holdings[1].rationale).toBe('Monopoly depository.');
  });

  it('parses object wrapper with title, prompt, and holdings', () => {
    const parsed = parseManualPortfolioJson(
      JSON.stringify({
        title: 'Midcap 20',
        prompt: 'Select 20 Nifty Midcap 150 Indian companies',
        holdings: [{ symbol: 'COFORGE', weight_pct: 100 }],
      })
    );
    expect(parsed.title).toBe('Midcap 20');
    expect(parsed.prompt_text).toBe(
      'Select 20 Nifty Midcap 150 Indian companies'
    );
    expect(parsed.holdings[0].rationale).toBe('Model selection');
  });
});
