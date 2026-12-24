export default function HomeLoading() {
  return (
    <div className="min-h-screen overflow-x-clip bg-[#F9F9FB] text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <div className="h-14 border-b border-zinc-200/80 bg-white/85 dark:border-zinc-800/80 dark:bg-zinc-950/85" />
      <main className="mx-auto max-w-6xl px-4 pt-5 pb-8 sm:px-6 sm:pt-8 sm:pb-10">
        <div className="space-y-3">
          <div className="flex flex-col items-start gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <div className="h-7 w-96 max-w-full animate-pulse rounded-md bg-zinc-200/70 dark:bg-zinc-800" />
            <div className="h-7 w-36 animate-pulse rounded-full border border-zinc-200/80 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
          </div>
          <div className="space-y-1.5">
            <div className="h-4 w-full max-w-3xl animate-pulse rounded bg-zinc-200/50 dark:bg-zinc-800/60" />
            <div className="h-4 w-4/5 max-w-2xl animate-pulse rounded bg-zinc-200/40 dark:bg-zinc-800/50" />
          </div>
          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div
                key={idx}
                className="h-16 animate-pulse rounded-lg border border-zinc-200/80 bg-zinc-50/70 dark:border-zinc-800/80 dark:bg-zinc-900/50"
              />
            ))}
          </div>
        </div>

        <div className="mt-5 overflow-hidden rounded-xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
          <div className="flex flex-col gap-2.5 border-b border-zinc-100 px-4 py-3.5 md:flex-row md:items-center md:justify-between md:px-5 dark:border-zinc-800/80">
            <div className="h-7 w-full max-w-64 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800" />
            <div className="h-8 w-full animate-pulse rounded-lg bg-zinc-100 md:w-56 dark:bg-zinc-800" />
          </div>

          <div className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="flex flex-col gap-3 px-4 py-4 md:flex-row md:items-center md:justify-between md:px-5"
              >
                <div className="space-y-2">
                  <div className="h-4 w-48 animate-pulse rounded bg-zinc-200/70 sm:w-64 dark:bg-zinc-800" />
                  <div className="h-3 w-36 animate-pulse rounded bg-zinc-100 sm:w-48 dark:bg-zinc-800/60" />
                </div>
                <div className="h-5 w-full animate-pulse rounded bg-zinc-100 md:w-72 dark:bg-zinc-800/70" />
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
