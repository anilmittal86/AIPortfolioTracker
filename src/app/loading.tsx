export default function HomeLoading() {
  return (
    <div className="min-h-screen bg-[#F9F9FB] text-zinc-950">
      <div className="h-14 border-b border-zinc-200/80 bg-white/85" />
      <main className="mx-auto max-w-6xl px-6 py-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-2">
            <div className="h-7 w-32 animate-pulse rounded-md bg-zinc-200/70" />
            <div className="h-4 w-72 animate-pulse rounded-md bg-zinc-200/50" />
          </div>
          <div className="h-7 w-36 animate-pulse rounded-full border border-zinc-200/80 bg-white" />
        </div>

        <div className="mt-6 flex items-center justify-between rounded-xl border border-zinc-200/80 bg-white px-5 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)]">
          <div className="h-4 w-44 animate-pulse rounded bg-zinc-100" />
          <div className="h-4 w-64 animate-pulse rounded bg-zinc-100" />
        </div>

        <div className="mt-5 overflow-hidden rounded-xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)]">
          <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-3.5">
            <div className="h-7 w-64 animate-pulse rounded-lg bg-zinc-100" />
            <div className="h-8 w-56 animate-pulse rounded-lg bg-zinc-100" />
          </div>
          <div className="divide-y divide-zinc-100">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between px-5 py-4"
              >
                <div className="space-y-2">
                  <div className="h-4 w-56 animate-pulse rounded bg-zinc-200/70" />
                  <div className="h-3 w-72 animate-pulse rounded bg-zinc-100" />
                </div>
                <div className="h-5 w-64 animate-pulse rounded bg-zinc-100" />
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
