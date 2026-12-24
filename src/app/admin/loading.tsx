export default function AdminLoading() {
  return (
    <div className="min-h-screen overflow-x-clip bg-[#F9F9FB] text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <div className="h-14 border-b border-zinc-200/80 bg-white/85 dark:border-zinc-800/80 dark:bg-zinc-950/85" />
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6 sm:py-10">
        <div className="space-y-5 rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-6 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="h-5 w-32 animate-pulse rounded bg-zinc-200/70 dark:bg-zinc-800" />
            <div className="h-7 w-44 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800" />
          </div>
          <div className="h-28 w-full animate-pulse rounded-lg border border-zinc-200/70 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950" />
          <div className="flex flex-wrap gap-2">
            <div className="h-8 w-28 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800" />
            <div className="h-8 w-28 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800" />
          </div>
          <div className="h-9 w-36 animate-pulse rounded-lg bg-zinc-200/70 dark:bg-zinc-800" />
        </div>

        <div className="space-y-5 rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-6 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
          <div className="flex items-center justify-between">
            <div className="h-4 w-48 animate-pulse rounded bg-zinc-200/70 dark:bg-zinc-800" />
            <div className="h-8 w-28 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800" />
          </div>
          <div className="divide-y divide-zinc-100 border-t border-zinc-100 dark:divide-zinc-800/70 dark:border-zinc-800">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between py-3.5"
              >
                <div className="space-y-2">
                  <div className="h-4 w-56 animate-pulse rounded bg-zinc-200/70 dark:bg-zinc-800" />
                  <div className="h-3 w-40 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800/60" />
                </div>
                <div className="h-3 w-16 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800/70" />
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
