import Link from 'next/link';
import { AppNav } from '@/components/app-nav';
import {
  isConsumerAuthConfigured,
  sanitizeRedirectPath,
} from '@/lib/auth/user';
import { SignInClient } from './sign-in-client';

export const dynamic = 'force-dynamic';

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const params = await searchParams;
  const nextPath = sanitizeRedirectPath(params.next, '/dashboard');
  const configured = isConsumerAuthConfigured();

  return (
    <div className="min-h-screen overflow-x-clip bg-[#F9F9FB] text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <AppNav active="portfolios" />

      <main className="mx-auto flex max-w-md flex-col justify-center px-4 py-14 sm:px-6 sm:py-20">
        <div className="rounded-xl border border-zinc-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-7 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
          <div className="mb-6">
            <h1 className="text-lg font-semibold tracking-[-0.02em] text-zinc-950 dark:text-zinc-50">
              Sign in to AI Portfolio Benchmark
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              Create, lock, and track your own India (NSE) and US portfolios
              with your OpenRouter key.
            </p>
          </div>

          <SignInClient nextPath={nextPath} configured={configured} />

          <div className="mt-6 border-t border-zinc-100 pt-4 text-center dark:border-zinc-800">
            <Link
              href="/"
              className="text-xs text-zinc-500 transition-colors hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              Back to public leaderboard
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
