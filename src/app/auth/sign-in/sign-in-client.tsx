'use client';

import { useState, type FormEvent } from 'react';
import { Mail } from 'lucide-react';
import { authClient } from '@/lib/auth/client';

interface SignInClientProps {
  nextPath: string;
  configured: boolean;
}

export function SignInClient({ nextPath, configured }: SignInClientProps) {
  const [email, setEmail] = useState('');
  const [loadingProvider, setLoadingProvider] = useState<
    'google' | 'magic-link' | null
  >(null);
  const [magicLinkSent, setMagicLinkSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!configured) {
    return (
      <div className="rounded-lg border border-amber-200/80 bg-amber-50/70 px-3.5 py-3 text-xs leading-relaxed text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200">
        Consumer authentication is not configured on this environment yet. Set{' '}
        <code className="font-mono text-[11px]">NEON_AUTH_BASE_URL</code> and{' '}
        <code className="font-mono text-[11px]">NEON_AUTH_COOKIE_SECRET</code>{' '}
        to enable sign-in.
      </div>
    );
  }

  async function handleGoogleSignIn() {
    if (loadingProvider) return;
    setError(null);
    setLoadingProvider('google');
    try {
      const res = await authClient.signIn.social({
        provider: 'google',
        callbackURL: nextPath,
      });
      if (res?.error) {
        setError(res.error.message || 'Unable to start Google sign-in.');
        setLoadingProvider(null);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to start Google sign-in right now.'
      );
      setLoadingProvider(null);
    }
  }

  async function handleMagicLinkSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loadingProvider) return;
    const trimmed = email.trim();
    if (!trimmed) return;

    setError(null);
    setMagicLinkSent(false);
    setLoadingProvider('magic-link');
    try {
      const res = await authClient.signIn.magicLink({
        email: trimmed,
        callbackURL: nextPath,
      });
      if (res?.error) {
        setError(res.error.message || 'Unable to send magic link.');
      } else {
        setMagicLinkSent(true);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to send magic link right now.'
      );
    } finally {
      setLoadingProvider(null);
    }
  }

  return (
    <div className="space-y-5">
      <button
        type="button"
        disabled={loadingProvider !== null}
        onClick={handleGoogleSignIn}
        className="inline-flex h-11 w-full items-center justify-center gap-2.5 rounded-lg border border-zinc-200 bg-white px-4 text-sm font-medium text-zinc-950 shadow-2xs transition-colors hover:bg-zinc-50 disabled:opacity-50 sm:h-10 sm:text-xs dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50 dark:shadow-none dark:hover:bg-zinc-900"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="h-4 w-4 shrink-0"
        >
          <path
            fill="currentColor"
            d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z"
          />
        </svg>
        <span>
          {loadingProvider === 'google'
            ? 'Redirecting to Google...'
            : 'Continue with Google'}
        </span>
      </button>

      <div className="relative flex items-center">
        <div className="w-full border-t border-zinc-200/80 dark:border-zinc-800" />
        <span className="shrink-0 bg-white px-3 text-[11px] uppercase tracking-[0.06em] text-zinc-400 dark:bg-zinc-900 dark:text-zinc-500">
          or
        </span>
        <div className="w-full border-t border-zinc-200/80 dark:border-zinc-800" />
      </div>

      {magicLinkSent ? (
        <div
          role="status"
          className="rounded-lg border border-emerald-200/80 bg-emerald-50/70 px-3.5 py-3 text-xs leading-relaxed text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          <p className="font-medium">Check your email</p>
          <p className="mt-1">
            We sent a sign-in link to{' '}
            <span className="font-mono font-medium">{email.trim()}</span>. Open
            the link to continue.
          </p>
        </div>
      ) : (
        <form onSubmit={handleMagicLinkSubmit} className="space-y-3">
          <div>
            <label
              htmlFor="signin-email"
              className="block text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500"
            >
              Email Address
            </label>
            <input
              id="signin-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="mt-1.5 flex h-11 w-full rounded-lg border border-zinc-200 bg-white px-3 text-base text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-9 sm:text-sm dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-400 dark:focus:ring-zinc-400/15"
            />
          </div>

          <button
            type="submit"
            disabled={loadingProvider !== null}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-zinc-950 px-4 text-sm font-medium text-white shadow-2xs transition-opacity hover:opacity-90 disabled:opacity-50 sm:h-9 sm:text-xs dark:bg-zinc-100 dark:text-zinc-950"
          >
            <Mail aria-hidden="true" className="h-3.5 w-3.5" />
            <span>
              {loadingProvider === 'magic-link'
                ? 'Sending link...'
                : 'Send Magic Link'}
            </span>
          </button>
        </form>
      )}

      {error ? (
        <p role="alert" className="text-xs text-rose-700 dark:text-rose-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
