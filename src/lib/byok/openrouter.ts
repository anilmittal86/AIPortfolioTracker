import { and, eq } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '@/db/schema';
import { userApiKeys } from '@/db/schema';
import {
  decryptUserSecret,
  encryptUserSecret,
  maskApiKeyLast4,
} from '@/lib/crypto/secrets';

type AnyPgDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export const OPENROUTER_PROVIDER = 'openrouter' as const;

export function openRouterAad(userId: string): string {
  return `${userId}:${OPENROUTER_PROVIDER}`;
}

export type OpenRouterValidationResult =
  | {
      valid: true;
      label: string | null;
      limitRemaining: number | null;
      isFreeTier: boolean;
    }
  | {
      valid: false;
      error: string;
    };

export interface UserOpenRouterKeyMeta {
  connected: boolean;
  key_last4: string | null;
  key_label: string | null;
  credit_limit_remaining: number | null;
  validated_at: string | null;
}

export async function validateOpenRouterKey(
  apiKey: string,
  fetchImpl: typeof fetch = fetch
): Promise<OpenRouterValidationResult> {
  const trimmed = apiKey.trim();
  if (!trimmed.startsWith('sk-or-v1-') || trimmed.length < 24) {
    return {
      valid: false,
      error: 'Invalid OpenRouter API key format (expected sk-or-v1-...).',
    };
  }

  try {
    const res = await fetchImpl('https://openrouter.ai/api/v1/key', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${trimmed}`,
      },
      signal: AbortSignal.timeout(10_000),
    });

    if (res.status === 401 || res.status === 403) {
      return {
        valid: false,
        error: 'OpenRouter rejected this API key (401/403 unauthorized).',
      };
    }

    if (!res.ok) {
      return {
        valid: false,
        error: `OpenRouter key check failed with HTTP ${res.status}.`,
      };
    }

    const body = (await res.json().catch(() => ({}))) as {
      data?: {
        label?: unknown;
        limit_remaining?: unknown;
        is_free_tier?: unknown;
      };
    };

    const data = body?.data ?? {};
    const label =
      typeof data.label === 'string' && data.label.trim()
        ? data.label.trim().slice(0, 120)
        : null;
    const limitRemaining =
      typeof data.limit_remaining === 'number' &&
      Number.isFinite(data.limit_remaining)
        ? data.limit_remaining
        : null;
    const isFreeTier = Boolean(data.is_free_tier);

    return {
      valid: true,
      label,
      limitRemaining,
      isFreeTier,
    };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err ?? '');
    const safe = raw.split(trimmed).join('[redacted]').slice(0, 160);
    return {
      valid: false,
      error: `Unable to reach OpenRouter to validate key: ${safe || 'network error'}`,
    };
  }
}

export async function getUserOpenRouterKeyMeta(
  db: AnyPgDb,
  userId: string
): Promise<UserOpenRouterKeyMeta> {
  const [row] = await db
    .select({
      key_last4: userApiKeys.key_last4,
      key_label: userApiKeys.key_label,
      credit_limit_remaining: userApiKeys.credit_limit_remaining,
      validated_at: userApiKeys.validated_at,
    })
    .from(userApiKeys)
    .where(
      and(
        eq(userApiKeys.user_id, userId),
        eq(userApiKeys.provider, OPENROUTER_PROVIDER)
      )
    )
    .limit(1);

  if (!row) {
    return {
      connected: false,
      key_last4: null,
      key_label: null,
      credit_limit_remaining: null,
      validated_at: null,
    };
  }

  return {
    connected: true,
    key_last4: row.key_last4,
    key_label: row.key_label ?? null,
    credit_limit_remaining: row.credit_limit_remaining ?? null,
    validated_at: row.validated_at ? row.validated_at.toISOString() : null,
  };
}

export async function saveUserOpenRouterKey(
  db: AnyPgDb,
  userId: string,
  apiKey: string,
  validation: {
    label: string | null;
    limitRemaining: number | null;
  }
): Promise<UserOpenRouterKeyMeta> {
  const trimmed = apiKey.trim();
  const encryptedKey = encryptUserSecret(trimmed, openRouterAad(userId));
  const keyLast4 = maskApiKeyLast4(trimmed);
  const now = new Date();

  await db
    .insert(userApiKeys)
    .values({
      user_id: userId,
      provider: OPENROUTER_PROVIDER,
      encrypted_key: encryptedKey,
      key_last4: keyLast4,
      key_label: validation.label,
      credit_limit_remaining: validation.limitRemaining,
      validated_at: now,
      updated_at: now,
    })
    .onConflictDoUpdate({
      target: [userApiKeys.user_id, userApiKeys.provider],
      set: {
        encrypted_key: encryptedKey,
        key_last4: keyLast4,
        key_label: validation.label,
        credit_limit_remaining: validation.limitRemaining,
        validated_at: now,
        updated_at: now,
      },
    });

  return {
    connected: true,
    key_last4: keyLast4,
    key_label: validation.label,
    credit_limit_remaining: validation.limitRemaining,
    validated_at: now.toISOString(),
  };
}

export async function deleteUserOpenRouterKey(
  db: AnyPgDb,
  userId: string
): Promise<boolean> {
  const deleted = await db
    .delete(userApiKeys)
    .where(
      and(
        eq(userApiKeys.user_id, userId),
        eq(userApiKeys.provider, OPENROUTER_PROVIDER)
      )
    )
    .returning({ id: userApiKeys.id });
  return deleted.length > 0;
}

/**
 * Internal server/worker-only helper. Never expose return value to HTTP responses or logs.
 */
export async function getDecryptedUserOpenRouterKey(
  db: AnyPgDb,
  userId: string
): Promise<string | null> {
  const [row] = await db
    .select({ encrypted_key: userApiKeys.encrypted_key })
    .from(userApiKeys)
    .where(
      and(
        eq(userApiKeys.user_id, userId),
        eq(userApiKeys.provider, OPENROUTER_PROVIDER)
      )
    )
    .limit(1);

  if (!row?.encrypted_key) return null;
  return decryptUserSecret(row.encrypted_key, openRouterAad(userId));
}
