export default function PortfolioDetailLoading() {
  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111]">
      <main className="mx-auto max-w-5xl px-6 py-12">
        <div className="h-3 w-28 animate-pulse rounded bg-[#FAFAFA]" />

        <header className="mt-6 space-y-2">
          <div className="h-7 w-72 animate-pulse rounded bg-[#EAEAEA]" />
          <div className="h-3 w-64 animate-pulse rounded bg-[#FAFAFA]" />
        </header>

        <section className="mt-6 rounded border border-[#EAEAEA] bg-[#FAFAFA] px-5 py-4">
          <div className="space-y-2">
            <div className="h-4 w-full animate-pulse rounded bg-[#EAEAEA]" />
            <div className="h-4 w-3/4 animate-pulse rounded bg-[#EAEAEA]" />
          </div>
        </section>

        <section className="mt-8 grid grid-cols-2 gap-6 border-y border-[#EAEAEA] py-6 sm:grid-cols-5">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div key={idx} className="space-y-2">
              <div className="h-3 w-8 animate-pulse rounded bg-[#FAFAFA]" />
              <div className="h-7 w-24 animate-pulse rounded bg-[#EAEAEA]" />
              <div className="h-3 w-28 animate-pulse rounded bg-[#FAFAFA]" />
            </div>
          ))}
        </section>

        <section className="mt-8 divide-y divide-[#EAEAEA]">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="flex items-center justify-between py-3.5">
              <div className="h-4 w-24 animate-pulse rounded bg-[#EAEAEA]" />
              <div className="h-4 w-44 animate-pulse rounded bg-[#FAFAFA]" />
              <div className="h-4 w-16 animate-pulse rounded bg-[#FAFAFA]" />
              <div className="h-4 w-20 animate-pulse rounded bg-[#EAEAEA]" />
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
