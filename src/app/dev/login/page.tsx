import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';

import { readNextParam } from '@/app/(customer)/(focus)/login/login-params';
import { LoadingCards } from '@/components/ui/state';
import { getDb } from '@/db';
import { getCurrentAccount } from '@/server/auth';
import { isSampleLoginOpen } from '@/server/auth/sample-login';

import { readSampleAccountStates } from './sample-account-store';
import { SAMPLE_ACCOUNT_GROUPS, sampleStateLabel } from './sample-accounts';
import { SampleLoginList } from './sample-login-list';

export const metadata: Metadata = { title: '샘플 계정으로 로그인' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// 샘플 계정으로 로그인(개발용, 12/22 nnoinn). 주소: /dev/login?next=/owner/slots (next는 로그인하고 갈 화면, 없어도 된다)
// 내 컴퓨터와 팀 접속 코드로 잠긴 미리보기에서만 열리고, 운영 주소에서는 404다(src/server/auth/sample-login.ts)
export default function SampleLoginPage({ searchParams }: { searchParams: SearchParams }) {
  if (!isSampleLoginOpen()) notFound();
  return (
    <main className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-4 py-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-xl font-bold">샘플 계정으로 로그인</h1>
        <p className="text-sm text-muted-foreground">
          화면을 시험할 때 쓰는 개발용 로그인이에요. 모두 같은 계정을 같이 써서, 다른 팀원이 바꾼
          내용도 보여요.
        </p>
        <ul className="list-disc pl-5 text-sm text-muted-foreground">
          <li>두 계정을 나란히 보려면 시크릿 창을 하나 더 열어 주세요.</li>
          <li>회원 탈퇴는 하지 말아 주세요. 그 계정을 다른 팀원도 못 쓰게 돼요.</li>
          <li>
            디자이너·매니저와 샵이 없는 계정은 시험하다 바뀌어도 처음 상태로 되돌릴 수 있어요.
            현동훈이나 강규민에게 말해 주세요.
          </li>
        </ul>
      </div>
      <Suspense fallback={<LoadingCards count={4} />}>
        <SampleAccounts searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function SampleAccounts({ searchParams }: { searchParams: SearchParams }) {
  // 빌드할 때 미리 그리지 않고 요청이 올 때 DB를 읽는다
  await connection();
  const emails = SAMPLE_ACCOUNT_GROUPS.flatMap((group) => group.accounts.map((it) => it.email));
  const [params, current, states] = await Promise.all([
    searchParams,
    getCurrentAccount(),
    readSampleAccountStates(getDb(), emails),
  ]);
  return (
    <SampleLoginList
      next={readNextParam(params.next)}
      groups={SAMPLE_ACCOUNT_GROUPS.map((group) => ({
        title: group.title,
        accounts: group.accounts.map(({ key, email, mode, title, note }) => ({
          key,
          title,
          note,
          state: sampleStateLabel(mode, states.get(email)),
          available: states.has(email),
          current: current?.email === email,
        })),
      }))}
    />
  );
}
