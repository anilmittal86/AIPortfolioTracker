import { redirect } from 'next/navigation';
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
    <main className="flex min-h-screen items-center justify-center bg-[#FFFFFF] px-4">
      <div className="w-full max-w-sm rounded border border-[#EAEAEA] bg-[#FFFFFF] p-6">
        <div className="mb-5 border-b border-[#EAEAEA] pb-4">
          <h1 className="text-base font-medium tracking-tight text-[#111111]">
            AI Portfolio Benchmark
          </h1>
          <p className="mt-1 text-xs text-[#6B7280]">
            Personal NSE equity benchmark workspace.
          </p>
        </div>
        <LoginForm nextPath={nextPath} />
      </div>
    </main>
  );
}
