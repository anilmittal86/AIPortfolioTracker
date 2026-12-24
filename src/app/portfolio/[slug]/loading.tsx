export default function PortfolioDetailLoading() {
  return (
    <div className="min-h-screen overflow-x-clip bg-[#F9F9FB] text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <div className="h-14 border-b border-zinc-200/80 bg-white/85 dark:border-zinc-800/80 dark:bg-zinc-950/85" />
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
        <div className="h-3.5 w-40 animate-pulse rounded bg-zinc-200/60 dark:bg-zinc-800" />

        <div className="mt-4 space-y-2">
          <div className="h-7 w-72 animate-pulse rounded bg-zinc-200/70 dark:bg-zinc-800" />
          <div className="h-4 w-80 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800/60" />
        </div>

        <div className="mt-6 rounded-xl border border-zinc-200/80 bg-white px-5 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
          <div className="space-y-2">
            <div className="h-3 w-16 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
            <div className="h-4 w-full animate-pulse rounded bg-zinc-200/60 dark:bg-zinc-800/70" />
            <div className="h-4 w-3/4 animate-pulse rounded bg-zinc-200/60 dark:bg-zinc-800/70" />
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="space-y-2 rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none"
            >
              <div className="h-3 w-8 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
              <div className="h-7 w-24 animate-pulse rounded bg-zinc-200/70 dark:bg-zinc-800/70" />
              <div className="h-3 w-28 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800/60" />
            </div>
          ))}
        </div>

        <div className="mt-6 overflow-hidden rounded-xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between px-5 py-4"
              >
                <div className="h-4 w-20 animate-pulse rounded bg-zinc-200/70 dark:bg-zinc-800" />
                <div className="h-4 w-28 animate-pulse rounded bg-zinc-100 sm:w-48 dark:bg-zinc-800/60" />
                <div className="hidden h-4 w-20 animate-pulse rounded bg-zinc-100 sm:block dark:bg-zinc-800/60" />
                <div className="h-4 w-16 animate-pulse rounded bg-zinc-200/60 sm:w-24 dark:bg-zinc-800/70" />
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
