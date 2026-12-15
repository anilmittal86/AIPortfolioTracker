export default function HomeLoading() {
  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111]">
      <main className="mx-auto max-w-5xl px-6 py-12">
        <header className="flex flex-col gap-5 border-b border-[#EAEAEA] pb-6 md:flex-row md:items-center md:justify-between">
          <div className="h-6 w-48 animate-pulse rounded bg-[#EAEAEA]" />
          <div className="flex flex-wrap items-center gap-4">
            <div className="h-8 w-52 animate-pulse rounded border border-[#EAEAEA] bg-[#FAFAFA]" />
            <div className="flex items-center gap-3">
              <div className="h-4 w-8 animate-pulse rounded bg-[#FAFAFA]" />
              <div className="h-4 w-24 animate-pulse rounded bg-[#FAFAFA]" />
              <div className="h-4 w-24 animate-pulse rounded bg-[#FAFAFA]" />
            </div>
            <span className="hidden h-4 w-px bg-[#EAEAEA] sm:inline-block" />
            <div className="h-4 w-10 animate-pulse rounded bg-[#FAFAFA]" />
          </div>
        </header>

        <div className="mt-2 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-[#EAEAEA] text-[11px] font-medium uppercase tracking-wider text-[#9CA3AF]">
                <th className="py-3 pr-4 text-left font-medium">Portfolio</th>
                <th className="px-3 py-3 text-left font-medium">Model</th>
                <th className="px-3 py-3 text-left font-medium">Inception</th>
                <th className="px-3 py-3 text-right font-medium">Stocks</th>
                <th className="px-3 py-3 text-right font-medium">1M</th>
                <th className="px-3 py-3 text-right font-medium">3M</th>
                <th className="px-3 py-3 text-right font-medium">6M</th>
                <th className="px-3 py-3 text-right font-medium">1Y</th>
                <th className="py-3 pl-3 text-right font-medium">ITD</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-[#EAEAEA] bg-[#FAFAFA]">
                <td colSpan={9} className="py-4">
                  <div className="h-4 w-44 animate-pulse rounded bg-[#EAEAEA]" />
                </td>
              </tr>
              {Array.from({ length: 4 }).map((_, idx) => (
                <tr key={idx} className="border-b border-[#EAEAEA]">
                  <td className="py-4 pr-4">
                    <div className="space-y-1.5">
                      <div className="h-4 w-48 animate-pulse rounded bg-[#EAEAEA]" />
                      <div className="h-3 w-64 animate-pulse rounded bg-[#FAFAFA]" />
                    </div>
                  </td>
                  <td className="px-3 py-4">
                    <div className="h-3.5 w-24 animate-pulse rounded bg-[#FAFAFA]" />
                  </td>
                  <td className="px-3 py-4">
                    <div className="h-3.5 w-20 animate-pulse rounded bg-[#FAFAFA]" />
                  </td>
                  <td colSpan={6} className="py-4 pl-3">
                    <div className="ml-auto h-3.5 w-56 animate-pulse rounded bg-[#FAFAFA]" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  );
}
