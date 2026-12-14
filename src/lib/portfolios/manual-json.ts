export interface ParsedManualHolding {
  symbol: string;
  weight_pct: number;
  rationale: string;
}

export interface ParsedManualPayload {
  title?: string;
  prompt_text?: string;
  model_id?: string;
  holdings: ParsedManualHolding[];
}

function stripJsonNoise(raw: string): string {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = (fenced ? fenced[1] : raw).trim();
  // Remove trailing commas before closing brackets/braces
  return body.replace(/,\s*([}\]])/g, '$1');
}

function parseWeightValue(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/%$/, '');
    return Number(cleaned);
  }
  return Number.NaN;
}

export function parseManualPortfolioJson(rawText: string): ParsedManualPayload {
  const cleaned = stripJsonNoise(rawText);
  if (!cleaned) {
    throw new Error('Paste a JSON array of holdings before validating.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    throw new Error(
      err instanceof Error
        ? `Invalid JSON syntax: ${err.message}`
        : 'Invalid JSON syntax.'
    );
  }

  let rawHoldings: unknown;
  let title: string | undefined;
  let promptText: string | undefined;
  let modelId: string | undefined;

  if (Array.isArray(parsed)) {
    rawHoldings = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    rawHoldings = obj.holdings ?? obj.stocks ?? obj.portfolio;
    if (typeof obj.title === 'string' && obj.title.trim()) {
      title = obj.title.trim();
    }
    const rawPrompt = obj.prompt_text ?? obj.prompt;
    if (typeof rawPrompt === 'string' && rawPrompt.trim()) {
      promptText = rawPrompt.trim();
    }
    const rawModel = obj.model_id ?? obj.model;
    if (typeof rawModel === 'string' && rawModel.trim()) {
      modelId = rawModel.trim();
    }
  }

  if (!Array.isArray(rawHoldings) || rawHoldings.length === 0) {
    throw new Error(
      'JSON must be a non-empty array of holdings or an object with a "holdings" array.'
    );
  }

  const holdings: ParsedManualHolding[] = rawHoldings.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`Holding at index ${idx} must be a JSON object.`);
    }
    const row = item as Record<string, unknown>;
    const rawSymbol = row.symbol ?? row.ticker ?? row.nse_symbol;
    if (typeof rawSymbol !== 'string' || !rawSymbol.trim()) {
      throw new Error(`Holding at index ${idx} is missing a "symbol" field.`);
    }
    const weight = parseWeightValue(
      row.weight_pct ?? row.weight ?? row.allocation_pct ?? row.allocation
    );
    if (!Number.isFinite(weight) || weight <= 0 || weight > 100) {
      throw new Error(
        `Holding "${rawSymbol}" has invalid weight_pct (must be > 0 and <= 100).`
      );
    }
    const rawRationale = row.rationale ?? row.reason ?? row.thesis;
    const rationale =
      typeof rawRationale === 'string' && rawRationale.trim()
        ? rawRationale.trim()
        : 'Model selection';

    return {
      symbol: rawSymbol.trim().toUpperCase().replace(/\.NS$/i, ''),
      weight_pct: weight,
      rationale,
    };
  });

  return {
    title,
    prompt_text: promptText,
    model_id: modelId,
    holdings,
  };
}
