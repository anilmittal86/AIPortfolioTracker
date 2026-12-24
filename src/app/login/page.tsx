import { redirect } from 'next/navigation';
import { ThemeToggle } from '@/components/theme-toggle';
import { isPasswordGateEnabled } from '@/lib/auth';
import { LoginForm } from './login-form';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  if (!isPasswordGateEnabled()) {
    redirect('/');
  }

  const params = await searchParams;
  const nextPath = params.next ?? '/';

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-x-clip bg-[#F9F9FB] px-4 py-8 dark:bg-zinc-950">
      <div className="fixed top-4 right-4">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-sm rounded-xl border border-zinc-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-6 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
        <div className="mb-5 border-b border-zinc-100 pb-4 dark:border-zinc-800">
          <div className="flex items-center gap-2 text-zinc-950 dark:text-zinc-50">
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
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
            <h1 className="text-[15px] font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
              AI Portfolio Benchmark
            </h1>
          </div>
          <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">
            Personal NSE equity benchmark workspace.
          </p>
        </div>
        <LoginForm nextPath={nextPath} />
      </div>
    </main>
  );
}
