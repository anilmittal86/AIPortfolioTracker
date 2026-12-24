'use client';

import { useState, type FormEvent } from 'react';

export function LoginForm({ nextPath }: { nextPath: string }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? 'Authentication failed');
        setSubmitting(false);
        return;
      }
      const target =
        nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/';
      window.location.assign(target);
    } catch {
      setError('Unable to verify password right now.');
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label
          htmlFor="app-password"
          className="block text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500"
        >
          Access Password
        </label>
        <input
          id="app-password"
          type="password"
          autoFocus
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Enter APP_PASSWORD"
          className="mt-1.5 flex h-11 w-full rounded-lg border border-zinc-200 bg-white px-3 text-base text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-9 sm:text-sm dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-400 dark:focus:ring-zinc-400/15"
        />
      </div>

      {error ? (
        <p className="text-xs text-rose-700 dark:text-rose-400">{error}</p>
      ) : null}

      <button
        type="submit"
        disabled={submitting}
        className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-zinc-950 px-4 text-sm font-medium text-white shadow-2xs transition-opacity hover:opacity-90 disabled:opacity-50 sm:h-9 sm:text-xs dark:bg-zinc-100 dark:text-zinc-950"
      >
        {submitting ? 'Verifying...' : 'Unlock'}
      </button>
    </form>
  );
}
