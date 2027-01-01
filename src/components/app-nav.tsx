'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BrandLogo } from '@/components/brand-logo';
import { NavProgress } from '@/components/nav-progress';
import { ThemeToggle } from '@/components/theme-toggle';
import { authClient } from '@/lib/auth/client';

interface AppNavProps {
  active: 'portfolios' | 'dashboard' | 'admin';
  showSignOut?: boolean;
  onSignOut?: () => void;
}

export function AppNav({
  active,
  showSignOut = false,
  onSignOut,
}: AppNavProps) {
  const router = useRouter();
  const session = authClient.useSession();
  const sessionUser = session.data?.user ?? null;
  const userInitial = (
    sessionUser?.name?.trim()?.[0] ||
    sessionUser?.email?.trim()?.[0] ||
    'U'
  ).toUpperCase();

  async function handleConsumerSignOut() {
    try {
      await authClient.signOut();
    } finally {
      router.refresh();
    }
  }

  return (
    <header className="sticky top-0 z-30 h-14 border-b border-zinc-200/80 bg-white/85 backdrop-blur-md dark:border-zinc-800/80 dark:bg-zinc-950/85">
      <NavProgress />
      <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-1.5 px-3 sm:gap-2 sm:px-6">
        <Link
          href="/"
          className="inline-flex min-w-0 shrink items-center gap-1.5 text-[12.5px] font-semibold tracking-[-0.02em] text-zinc-950 sm:gap-2.5 sm:text-[14px] dark:text-zinc-50"
        >
          <BrandLogo size={18} />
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

          {sessionUser ? (
            <Link
              href="/dashboard"
              prefetch={true}
              className={`inline-flex min-h-[40px] items-center rounded-lg px-1.5 py-1.5 text-xs whitespace-nowrap transition-colors sm:min-h-0 sm:px-3 ${
                active === 'dashboard'
                  ? 'bg-zinc-100 font-medium text-zinc-950 dark:bg-zinc-800 dark:text-zinc-50'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              My Dashboard
            </Link>
          ) : null}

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

          {sessionUser ? (
            <div className="ml-0.5 flex items-center gap-1">
              <span
                title={sessionUser.email || sessionUser.name || 'Signed in'}
                className="hidden h-6 w-6 items-center justify-center rounded-full bg-zinc-950 text-[10px] font-semibold text-white sm:inline-flex dark:bg-zinc-100 dark:text-zinc-950"
              >
                {userInitial}
              </span>
              {!showSignOut ? (
                <button
                  type="button"
                  onClick={() => void handleConsumerSignOut()}
                  className="inline-flex min-h-[40px] items-center rounded-lg px-1.5 py-1.5 text-xs whitespace-nowrap text-zinc-400 transition-colors hover:text-zinc-900 sm:min-h-0 sm:px-2 dark:text-zinc-500 dark:hover:text-zinc-100"
                >
                  Sign out
                </button>
              ) : null}
            </div>
          ) : !session.isPending && !session.error ? (
            <Link
              href="/auth/sign-in"
              className="ml-0.5 inline-flex min-h-[40px] items-center rounded-lg border border-zinc-200/80 bg-white px-2.5 py-1 text-xs font-medium whitespace-nowrap text-zinc-700 transition-colors hover:border-zinc-300 hover:text-zinc-950 sm:min-h-0 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-zinc-700"
            >
              Sign in
            </Link>
          ) : null}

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
