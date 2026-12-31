'use client';

import Link from 'next/link';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="min-h-screen overflow-x-clip bg-[#F9F9FB] text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <main className="mx-auto max-w-md px-4 py-16 sm:px-6 sm:py-24">
        <div className="space-y-4 rounded-xl border border-zinc-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-6 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
          <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
            Application Error
          </p>
          <h1 className="text-lg font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
            Unable to load view
          </h1>
          <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            {process.env.NODE_ENV === 'production'
              ? 'An unexpected error occurred while loading this page.'
              : error.message?.trim() ||
                'An unexpected error occurred while loading this page.'}
          </p>
          <div className="flex flex-wrap items-center gap-4 pt-2">
            <button
              type="button"
              onClick={reset}
              className="inline-flex h-11 items-center rounded-lg bg-zinc-950 px-4 text-xs font-medium text-white transition-opacity hover:opacity-90 sm:h-8 dark:bg-zinc-100 dark:text-zinc-950"
            >
              Retry
            </button>
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center text-xs text-zinc-500 transition-colors hover:text-zinc-950 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-50"
            >
              Back to portfolios
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
