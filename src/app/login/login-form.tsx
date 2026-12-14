'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Lock } from 'lucide-react';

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
          className="block text-[11px] font-medium uppercase tracking-wider text-[#6B7280]"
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
          className="mt-1.5 flex h-9 w-full rounded-md border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:outline-none"
        />
      </div>

      {error ? (
        <p className="rounded border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1.5 text-xs text-[#B91C1C]">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={submitting}
        className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md bg-[#111827] px-4 text-xs font-medium text-white transition-colors hover:bg-[#1F2937] disabled:opacity-50"
      >
        <Lock className="h-3.5 w-3.5" />
        {submitting ? 'Verifying...' : 'Unlock Dashboard'}
      </button>
    </form>
  );
}
