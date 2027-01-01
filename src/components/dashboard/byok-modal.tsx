'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Check, KeyRound, Lock, Trash2, X } from 'lucide-react';
import type { UserOpenRouterKeyMeta } from '@/lib/byok/openrouter';

interface ByokModalProps {
  open: boolean;
  keyMeta: UserOpenRouterKeyMeta;
  onClose: () => void;
  onKeyMetaChange: (next: UserOpenRouterKeyMeta) => void;
}

export function ByokModal({
  open,
  keyMeta,
  onClose,
  onKeyMetaChange,
}: ByokModalProps) {
  const [tab, setTab] = useState<'byok' | 'credits'>('byok');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (open) {
      setError(null);
      setNotice(null);
      setApiKeyInput('');
    }
  }, [open]);

  if (!open) return null;

  async function handleSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    const trimmed = apiKeyInput.trim();
    if (!trimmed) return;

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/my/api-keys/openrouter', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: trimmed }),
      });
      const body = (await res.json().catch(() => ({}))) as
        | (UserOpenRouterKeyMeta & { error?: string })
        | { error?: string };
      if (!res.ok) {
        setError(body.error ?? 'Failed to verify and save OpenRouter key.');
        return;
      }
      const meta = body as UserOpenRouterKeyMeta;
      onKeyMetaChange(meta);
      setApiKeyInput('');
      setNotice('OpenRouter key verified, encrypted, and connected.');
    } catch {
      setError('Network error while saving OpenRouter key.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDisconnect() {
    if (disconnecting) return;
    setDisconnecting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/my/api-keys/openrouter', {
        method: 'DELETE',
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? 'Failed to disconnect key.');
        return;
      }
      onKeyMetaChange({
        connected: false,
        key_last4: null,
        key_label: null,
        credit_limit_remaining: null,
        validated_at: null,
      });
      setNotice('OpenRouter key disconnected and deleted.');
    } catch {
      setError('Network error while disconnecting key.');
    } finally {
      setDisconnecting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px] dark:bg-black/65"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="byok-modal-title"
        className="w-full max-w-md overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="flex items-start justify-between gap-3 border-b border-zinc-100 px-5 py-4 dark:border-zinc-800">
          <div>
            <h2
              id="byok-modal-title"
              className="text-sm font-semibold text-zinc-950 dark:text-zinc-50"
            >
              API Access &amp; Billing
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              Runs use your own OpenRouter credits.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-zinc-100 px-5 pt-3 dark:border-zinc-800">
          <div role="tablist" className="flex gap-4">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'byok'}
              onClick={() => setTab('byok')}
              className={`border-b-2 pb-2.5 text-xs font-medium transition-colors ${
                tab === 'byok'
                  ? 'border-zinc-950 text-zinc-950 dark:border-zinc-100 dark:text-zinc-50'
                  : 'border-transparent text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
              }`}
            >
              OpenRouter Key (BYOK)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'credits'}
              onClick={() => setTab('credits')}
              className={`border-b-2 pb-2.5 text-xs font-medium transition-colors ${
                tab === 'credits'
                  ? 'border-zinc-950 text-zinc-950 dark:border-zinc-100 dark:text-zinc-50'
                  : 'border-transparent text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
              }`}
            >
              Platform Credits (Coming Soon)
            </button>
          </div>
        </div>

        <div className="p-5">
          {tab === 'byok' ? (
            <div className="space-y-4">
              {keyMeta.connected ? (
                <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/70 px-3.5 py-3 text-xs text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-200">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 font-medium">
                        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        <span>
                          Connected ·{' '}
                          <span className="font-mono">
                            ••••{keyMeta.key_last4}
                          </span>
                        </span>
                      </div>
                      {keyMeta.key_label ? (
                        <p className="truncate text-[11px] opacity-80">
                          Label: {keyMeta.key_label}
                        </p>
                      ) : null}
                      {keyMeta.credit_limit_remaining !== null ? (
                        <p className="font-mono text-[11px] tabular-nums opacity-90">
                          Remaining limit: $
                          {keyMeta.credit_limit_remaining.toFixed(2)}
                        </p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      disabled={disconnecting}
                      onClick={() => void handleDisconnect()}
                      className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50 sm:min-h-0 dark:border-rose-900/60 dark:bg-zinc-950 dark:text-rose-400 dark:hover:bg-rose-950/40"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>
                        {disconnecting ? 'Removing...' : 'Disconnect Key'}
                      </span>
                    </button>
                  </div>
                </div>
              ) : null}

              <form onSubmit={handleSave} className="space-y-3">
                <div>
                  <label
                    htmlFor="openrouter-byok-input"
                    className="block text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500"
                  >
                    {keyMeta.connected
                      ? 'Replace OpenRouter API Key'
                      : 'OpenRouter API Key'}
                  </label>
                  <div className="relative mt-1.5">
                    <KeyRound
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400"
                    />
                    <input
                      id="openrouter-byok-input"
                      type="password"
                      autoComplete="off"
                      required
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder="sk-or-v1-..."
                      className="h-11 w-full rounded-lg border border-zinc-200 bg-white pr-3 pl-9 font-mono text-base text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-9 sm:text-xs dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-400 dark:focus:ring-zinc-400/15"
                    />
                  </div>
                </div>

                <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                  <Lock
                    aria-hidden="true"
                    className="mt-0.5 h-3 w-3 shrink-0 text-zinc-400"
                  />
                  <span>
                    Encrypted at rest with AES-256-GCM bound to your account and
                    decrypted only inside the isolated worker during your run.
                  </span>
                </p>

                {error ? (
                  <p
                    role="alert"
                    className="text-xs text-rose-700 dark:text-rose-400"
                  >
                    {error}
                  </p>
                ) : null}
                {notice ? (
                  <p
                    role="status"
                    className="text-xs text-emerald-700 dark:text-emerald-400"
                  >
                    {notice}
                  </p>
                ) : null}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="inline-flex min-h-[40px] items-center rounded-lg px-3 text-xs text-zinc-500 hover:text-zinc-950 sm:min-h-0 sm:py-2 dark:text-zinc-400 dark:hover:text-zinc-100"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={saving || !apiKeyInput.trim()}
                    className="inline-flex min-h-[40px] items-center rounded-lg bg-zinc-950 px-4 text-xs font-medium text-white shadow-2xs transition-opacity hover:opacity-90 disabled:opacity-50 sm:min-h-0 sm:py-2 dark:bg-zinc-100 dark:text-zinc-950"
                  >
                    {saving ? 'Verifying...' : 'Verify & Save Key'}
                  </button>
                </div>
              </form>
            </div>
          ) : (
            <div className="space-y-3 py-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
              <p className="font-medium text-zinc-950 dark:text-zinc-100">
                Prepaid credit packs are coming soon.
              </p>
              <p>
                Prefer not to manage an OpenRouter account? Soon you&apos;ll be
                able to purchase prepaid run credits directly here to benchmark
                frontier AI models in one click.
              </p>
              <div className="rounded-lg border border-zinc-200/80 bg-zinc-50/70 px-3.5 py-2.5 text-[11px] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
                For now, connect a free or funded OpenRouter API key in the{' '}
                <button
                  type="button"
                  onClick={() => setTab('byok')}
                  className="font-medium text-zinc-950 underline underline-offset-2 dark:text-zinc-200"
                >
                  OpenRouter Key (BYOK)
                </button>{' '}
                tab.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
