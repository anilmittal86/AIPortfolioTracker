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
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111]">
      <main className="mx-auto max-w-md px-6 py-24">
        <div className="space-y-4 border-t border-[#EAEAEA] pt-6">
          <p className="text-xs font-medium uppercase tracking-wider text-[#9CA3AF]">
            Application Error
          </p>
          <h1 className="text-lg font-medium tracking-tight text-[#111111]">
            Unable to load page
          </h1>
          <p className="text-xs leading-relaxed text-[#6B7280]">
            {error.message?.trim() ||
              'An unexpected error occurred while loading this view.'}
          </p>
          <div className="flex items-center gap-4 pt-2">
            <button
              type="button"
              onClick={reset}
              className="h-8 rounded bg-[#111111] px-4 text-xs font-medium text-white transition-opacity hover:opacity-90"
            >
              Retry
            </button>
            <Link
              href="/"
              className="text-xs text-[#6B7280] transition-colors hover:text-[#111111]"
            >
              Back to comparison
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
