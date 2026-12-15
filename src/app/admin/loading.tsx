export default function AdminLoading() {
  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111]">
      <main className="mx-auto max-w-2xl space-y-12 px-6 py-12">
        <header className="flex items-center justify-between border-b border-[#EAEAEA] pb-5">
          <div className="space-y-2.5">
            <div className="h-3 w-28 animate-pulse rounded bg-[#FAFAFA]" />
            <div className="h-6 w-20 animate-pulse rounded bg-[#EAEAEA]" />
          </div>
        </header>

        <section className="space-y-5">
          <div className="h-3 w-24 animate-pulse rounded bg-[#EAEAEA]" />
          <div className="h-28 w-full animate-pulse rounded border border-[#EAEAEA] bg-[#FAFAFA]" />
          <div className="flex flex-wrap gap-2">
            <div className="h-8 w-28 animate-pulse rounded border border-[#EAEAEA] bg-[#FAFAFA]" />
            <div className="h-8 w-32 animate-pulse rounded border border-[#EAEAEA] bg-[#FAFAFA]" />
            <div className="h-8 w-28 animate-pulse rounded border border-[#EAEAEA] bg-[#FAFAFA]" />
          </div>
          <div className="h-9 w-36 animate-pulse rounded bg-[#EAEAEA]" />
        </section>

        <section className="space-y-6 border-t border-[#EAEAEA] pt-10">
          <div className="flex items-center justify-between">
            <div className="h-3 w-48 animate-pulse rounded bg-[#EAEAEA]" />
            <div className="h-8 w-28 animate-pulse rounded border border-[#EAEAEA] bg-[#FAFAFA]" />
          </div>
          <div className="divide-y divide-[#EAEAEA] border-t border-[#EAEAEA]">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-4 py-3.5"
              >
                <div className="space-y-2">
                  <div className="h-4 w-56 animate-pulse rounded bg-[#EAEAEA]" />
                  <div className="h-3 w-40 animate-pulse rounded bg-[#FAFAFA]" />
                </div>
                <div className="h-3 w-12 animate-pulse rounded bg-[#FAFAFA]" />
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
