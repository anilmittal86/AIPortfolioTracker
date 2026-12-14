'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

export function LoginForm({ nextPath }: { nextPath: string }) {
  const router = useRouter();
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
      router.push(target);
      router.refresh();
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
          className="block text-[11px] font-medium uppercase tracking-wider text-[#9CA3AF]"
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
          className="mt-1.5 flex h-9 w-full rounded border border-[#EAEAEA] bg-white px-3 text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
        />
      </div>

      {error ? <p className="text-xs text-[#B91C1C]">{error}</p> : null}

      <button
        type="submit"
        disabled={submitting}
        className="inline-flex h-9 w-full items-center justify-center rounded bg-[#111111] px-4 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {submitting ? 'Verifying...' : 'Unlock'}
      </button>
    </form>
  );
}
