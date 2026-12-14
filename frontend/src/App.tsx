import { BarChart3 } from 'lucide-react';

export function App() {
  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111827]">
      <header className="border-b border-[#E5E7EB] bg-white">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="h-4 w-4 text-[#111827]" />
            <h1 className="text-base font-semibold tracking-tight text-[#111827]">
              AI Portfolio Benchmark
            </h1>
          </div>
          <span className="rounded border border-[#E5E7EB] bg-[#F8F9FA] px-2 py-0.5 font-mono text-xs text-[#6B7280]">
            Phase 1 Scaffold
          </span>
        </div>
      </header>
      <main className="mx-auto max-w-[1440px] px-6 py-8">
        <div className="rounded-md border border-[#E5E7EB] bg-[#F8F9FA] p-6">
          <p className="text-sm font-medium text-[#111827]">
            Local NSE Equity Benchmark Environment Initialized
          </p>
          <p className="mt-1 text-xs text-[#6B7280]">
            SQLite WAL database and NSE starter universe ready. Full dashboard views will be built in Phase 4.
          </p>
        </div>
      </main>
    </div>
  );
}

export default App;
