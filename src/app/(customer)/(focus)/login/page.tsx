import { Suspense } from 'react';
import type { Metadata } from 'next';

import { Skeleton } from '@/components/ui/skeleton';
import { getCurrentAccount } from '@/server/auth';
import { readRecentProvider } from '@/server/auth/recent-provider';
import { sampleLoginHref } from '@/server/auth/sample-login';

import { LoginForm } from './login-form';
import { parseLoginError, parseLoginMode, readNextParam } from './login-params';

export const metadata: Metadata = { title: '로그인' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// 로그인 화면 (J8, C-101). 주소: /login?mode=customer|owner&next=/... (#47 8장)
// 주소 값(searchParams)은 요청 때만 알 수 있어서 <Suspense> 안에서 읽는다(Cache Components).
// 이미 로그인했는데 다른 계정 모드로 들어와 있으면(예: 원장님 모드에서 고객 화면) 다시 로그인하지 않고 계속하게 한다.
export default function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<LoginSkeleton />}>
      <LoginContent searchParams={searchParams} />
    </Suspense>
  );
}

async function LoginContent({ searchParams }: { searchParams: SearchParams }) {
  const [params, account, recentProvider] = await Promise.all([
    searchParams,
    getCurrentAccount(),
    readRecentProvider(),
  ]);
  const mode = parseLoginMode(params.mode);
  const error = parseLoginError(params.error);
  const nextParam = readNextParam(params.next);
  return (
    // Next.js는 떠난 화면을 고른 값 그대로 남겨 둔다(Activity). 주소의 모드·실패 이유가 바뀌면 새 화면으로 시작한다
    <LoginForm
      key={`${mode}:${error ?? ''}`}
      initialMode={mode}
      nextParam={nextParam}
      error={error}
      signedInEmail={account?.email ?? null}
      recentProvider={recentProvider}
      sampleLoginHref={sampleLoginHref(nextParam)}
    />
  );
}

function LoginSkeleton() {
  return (
    <div className="flex flex-1 flex-col gap-6 px-4 py-12 max-md:bg-card">
      <Skeleton className="mx-auto h-8 w-40" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}
