'use client';

import Link from 'next/link';
import { NavProgress } from '@/components/nav-progress';
import { ThemeToggle } from '@/components/theme-toggle';

interface AppNavProps {
  active: 'portfolios' | 'admin';
  showSignOut?: boolean;
  onSignOut?: () => void;
}

export function AppNav({
  active,
  showSignOut = false,
  onSignOut,
}: AppNavProps) {
  return (
    <header className="sticky top-0 z-30 h-14 border-b border-zinc-200/80 bg-white/85 backdrop-blur-md dark:border-zinc-800/80 dark:bg-zinc-950/85">
      <NavProgress />
      <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-1.5 px-3 sm:gap-2 sm:px-6">
        <Link
          href="/"
          className="inline-flex min-w-0 shrink items-center gap-1.5 text-[12.5px] font-semibold tracking-[-0.015em] text-zinc-950 sm:gap-2.5 sm:text-[14px] dark:text-zinc-50"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 18 18"
            fill="none"
            aria-hidden="true"
            className="shrink-0 text-zinc-950 dark:text-zinc-50"
          >
            <rect
              x="1"
              y="1"
              width="16"
              height="16"
              rx="4"
              stroke="currentColor"
              strokeWidth="1.4"
            />
            <path
              d="M5.25 12.25V8.75M9 12.25V5.75M12.75 12.25V7.5"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          </svg>
          <span className="truncate">AI Portfolio Benchmark</span>
        </Link>

        <nav
          aria-label="Primary navigation"
          className="flex shrink-0 items-center gap-0.5 sm:gap-1"
        >
          <Link
            href="/"
            prefetch={true}
            className={`inline-flex min-h-[40px] items-center rounded-lg px-1.5 py-1.5 text-xs whitespace-nowrap transition-colors sm:min-h-0 sm:px-3 ${
              active === 'portfolios'
                ? 'bg-zinc-100 font-medium text-zinc-950 dark:bg-zinc-800 dark:text-zinc-50'
                : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
            }`}
          >
            Portfolios
          </Link>
          <Link
            href="/admin"
            prefetch={true}
            className={`inline-flex min-h-[40px] items-center rounded-lg px-1.5 py-1.5 text-xs whitespace-nowrap transition-colors sm:min-h-0 sm:px-3 ${
              active === 'admin'
                ? 'bg-zinc-100 font-medium text-zinc-950 dark:bg-zinc-800 dark:text-zinc-50'
                : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
            }`}
          >
            Admin
          </Link>

          <span
            aria-hidden="true"
            className="mx-0.5 h-4 w-px bg-zinc-200/80 sm:mx-1 dark:bg-zinc-800"
          />
          <ThemeToggle />

          {showSignOut && onSignOut ? (
            <button
              type="button"
              onClick={onSignOut}
              className="ml-0.5 inline-flex min-h-[40px] items-center rounded-lg px-1.5 py-1.5 text-xs whitespace-nowrap text-zinc-400 transition-colors hover:text-zinc-900 sm:min-h-0 sm:px-2.5 dark:text-zinc-500 dark:hover:text-zinc-100"
            >
              Sign out
            </button>
          ) : null}
        </nav>
      </div>
    </header>
  );
}
