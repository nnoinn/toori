import { Suspense } from 'react';
import type { Metadata } from 'next';

import { BackButton } from '@/components/ui/back-button';
import { LoadingCards } from '@/components/ui/state';
import { isUuid } from '@/lib/uuid';
import { ensureAdminPage } from '@/server/auth';

import { AdminMissing } from '../../../../missing';
import { ownerDetailHref, usersHref } from '../../../format';
import { AdminHistoryList } from '../../../history-list';
import {
  type AccountHistorySearch,
  readAccountHistorySearch,
} from '@/components/ui/account-history-query';

export const metadata: Metadata = { title: '원장님 이력' };

type Params = Promise<{ ownerId: string }>;
type SearchParams = Promise<AccountHistorySearch>;

// 원장님 계정 이력 (#374, AUTH-13). 주소: /admin/users/owners/[ownerId]/history?from=…&to=…&kind=…&page=… (조회만, 볼 때마다 열람 기록)
// 원장님 회원 상세의 [이력 보기]와 입점 심사 상세의 [원장님 이력 보기]에서 들어온다. 원장님 내 계정의 계정 이력(정민석)과 같은 함수·문구를 쓴다
export default function AdminOwnerHistoryPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  return (
    <main className="flex w-full max-w-4xl flex-1 flex-col gap-4 p-6">
      <div className="flex items-center gap-2">
        <Suspense fallback={<BackButton fallbackHref={usersHref({ tab: 'owners' })} />}>
          <BackToOwner params={params} />
        </Suspense>
        <h1 className="text-xl font-bold">원장님 이력</h1>
      </div>
      <Suspense fallback={<LoadingCards count={1} />}>
        <History params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

/** 주소로 바로 들어왔으면 그 원장님의 회원 상세로 돌아간다 */
async function BackToOwner({ params }: { params: Params }) {
  const { ownerId } = await params;
  return <BackButton fallbackHref={ownerDetailHref(ownerId)} />;
}

async function History({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  await ensureAdminPage();
  const { ownerId } = await params;
  if (!isUuid(ownerId)) return <AdminMissing kind="owner" />;
  return (
    <AdminHistoryList
      accountType="owner"
      accountId={ownerId}
      query={readAccountHistorySearch(await searchParams, 'owner')}
      path={`${ownerDetailHref(ownerId)}/history`}
    />
  );
}
